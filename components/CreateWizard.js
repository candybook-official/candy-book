'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SignInCard } from './SignInGate';
import NameHint from './NameHint';
import { TxSteps, refreshMe, sol, symbol, useApi, useMe, useTxFlow, useUpload, usd } from './client';
import LinksEditor from './LinksEditor';
import ShieldIcon from './ShieldIcon';
import { curvePriceCents } from '../lib/curve.mjs';
import { MAX_PAYOUTS, MAX_PHASES, MAX_REFERRAL_PCT, validateCollection } from '../lib/collection-rules.mjs';
import Loader from './Loader';
import Img from './Img';
import { WriteButton, useWriter } from './ai/shared';
import LaunchScene from './LaunchScene';
import CancelCollection from './CancelCollection';

// Create a collection: details -> zip upload -> review + pay -> deploy progress -> live.
// Every field is checked as you type (same rules the server uses).

const SETUP = ['PAID', 'UPLOADING', 'DEPLOYING'];
const DONE = ['LIVE', 'ENDING', 'CLOSED'];
const HOUR = 3_600_000;
const DAY = 86_400_000;

const toLocalInput = (d) => {
  if (!d) return '';
  const x = new Date(d);
  const pad = (n) => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(x.getHours())}:${pad(x.getMinutes())}`;
};

const GATE_LABELS = {
  public: 'Everyone',
  allowlist: 'Allowlisted wallets',
  nft: 'Holders of an NFT collection',
  token: `$${symbol} holders`,
};

function newPhase(i) {
  return {
    name: i === 0 ? 'Public' : `Phase ${i + 1}`,
    startAt: '',
    length: i === 0 ? '' : '1',
    unit: 'days',
    priceUsd: '5',
    walletLimit: '',
    supplyCap: '',
    gate: 'public',
    allowlist: '',
    gateCollection: '',
    gateMinUsd: '',
  };
}

const PRICING_OPTIONS = [
  { value: 'curve', title: 'Bonding curve', tag: 'Tradable day one', text: 'The price rises a little with every NFT minted, and the Candybook pool lets holders sell back any time.' },
  { value: 'fixed', title: 'Fixed price', tag: '', text: 'You set the price of each mint phase.' },
];

function CurvePreview({ startUsd, stepPct }) {
  const start = Math.round(Number(startUsd) * 100);
  const step = Math.round(Number(stepPct) * 100);
  if (!(start > 0) || !(step > 0)) return null;
  return (
    <div className="curve-preview">
      {[1, 100, 500, 1000].map((n) => (
        <span key={n}>
          <span className="note small block">NFT #{n.toLocaleString()}</span>
          <strong>{usd(curvePriceCents(start, step, n - 1) / 100)}</strong>
        </span>
      ))}
    </div>
  );
}

const MINT_MODE_OPTIONS = [
  { value: 'pick', title: 'Buyers pick', text: 'Buyers browse the NFTs still available and choose the one they mint.' },
  { value: 'random', title: 'Random', text: 'Each buyer gets a random NFT from the collection.' },
];

const STANDARD_OPTIONS = [
  { value: 'core', title: 'Metaplex Core', tag: 'Lower fees', text: 'The current standard. Buyers pay about 0.003 SOL per NFT.' },
  { value: 'legacy', title: 'Metaplex Legacy', tag: '', text: 'The older standard, supported everywhere. Buyers pay about 0.012 SOL per NFT.' },
  { value: 'compressed', title: 'Compressed NFT', tag: 'Lowest fees', text: 'Almost free to mint. You pay a one-time storage fee up front, sized for your supply.' },
];

function emptyForm() {
  return { escrow: false, pricing: 'curve', curveStartUsd: '5', curveStepPct: '2', links: [], standard: 'core', mintMode: 'pick', name: '', symbol: '', description: '', website: '', x: '', royaltyPct: '5', maxPerWallet: '', hidden: false, referralPct: '0', payouts: [], phases: [newPhase(0)] };
}

function formFrom(c) {
  const now = new Date();
  return {
    standard: c.standard || 'core',
    mintMode: c.mintMode || 'random',
    pricing: c.pricing || 'fixed',
    escrow: Boolean(c.escrow),
    curveStartUsd: c.curveStartUsd != null ? String(c.curveStartUsd) : '5',
    curveStepPct: c.curveStepPct != null ? String(c.curveStepPct) : '2',
    links: (c.links ?? []).map((l) => ({ icon: l.icon ?? null, label: l.label, url: l.url })),
    name: c.name,
    symbol: c.symbol || '',
    description: c.description || '',
    website: c.website || '',
    x: c.x || '',
    royaltyPct: String(c.royaltyPct),
    maxPerWallet: c.maxPerWallet ? String(c.maxPerWallet) : '',
    hidden: Boolean(c.hiddenMint),
    referralPct: String(c.referralPct ?? 0),
    payouts: c.payouts?.length === 1 && c.payouts[0].wallet === c.creator ? [] : (c.payouts ?? []).map((p) => ({ wallet: p.wallet, pct: String(p.pct) })),
    phases: (c.phases ?? []).map((p, i) => {
      const ms = p.endAt ? new Date(p.endAt) - new Date(p.startAt) : null;
      const inHours = ms != null && (ms < 2 * DAY || ms % DAY !== 0);
      return {
        name: p.name,
        startAt: i === 0 && new Date(p.startAt) <= now ? '' : toLocalInput(p.startAt),
        length: ms == null ? '' : String(inHours ? Math.round((ms / HOUR) * 100) / 100 : ms / DAY),
        unit: inHours ? 'hours' : 'days',
        priceUsd: String(p.priceUsd),
        walletLimit: p.walletLimit ? String(p.walletLimit) : '',
        supplyCap: p.supplyCap ? String(p.supplyCap) : '',
        gate: p.gate,
        allowlist: null, // untouched: keep the saved list
        gateCollection: p.gateCollection || '',
        gateMinUsd: p.gateMinUsd ? String(p.gateMinUsd) : '',
      };
    }),
  };
}

/** Form -> request body. A blank start means "now" for the first phase, "right after the previous one" for the others. */
function toBody(f) {
  let prevEnd = null;
  const phases = f.phases.map((p, i) => {
    let start = p.startAt ? new Date(p.startAt) : i === 0 ? new Date() : prevEnd;
    const blankLen = String(p.length ?? '').trim() === '';
    const len = Number(p.length);
    const end = blankLen || !start ? null : Number.isFinite(len) && len > 0 ? new Date(start.getTime() + len * (p.unit === 'hours' ? HOUR : DAY)) : 'bad';
    prevEnd = end instanceof Date ? end : null;
    const out = {
      name: p.name,
      startAt: p.startAt ? start?.toISOString() : i === 0 ? null : start?.toISOString() ?? null,
      endAt: end === 'bad' ? 'bad' : end ? end.toISOString() : null,
      priceUsd: p.priceUsd,
      walletLimit: p.walletLimit,
      supplyCap: p.supplyCap,
      gate: p.gate,
      gateCollection: p.gateCollection,
      gateMinUsd: p.gateMinUsd,
    };
    if (p.gate === 'allowlist' && p.allowlist != null) out.allowlist = p.allowlist;
    return out;
  });
  return {
    standard: f.standard,
    mintMode: f.mintMode,
    pricing: f.pricing,
    escrow: f.escrow,
    curveStartUsd: f.curveStartUsd,
    curveStepPct: f.curveStepPct,
    links: f.links,
    name: f.name,
    symbol: f.symbol,
    description: f.description,
    website: f.website,
    x: f.x,
    royaltyPct: f.royaltyPct,
    maxPerWallet: f.maxPerWallet,
    hidden: f.hidden,
    referralPct: f.referralPct,
    payouts: f.payouts,
    phases,
  };
}

function Field({ label, hint, error, children }) {
  return (
    <label className="field">
      {label && <span className="label">{label}</span>}
      {children}
      {error ? <span className="field-error">{error}</span> : hint ? <span className="note small">{hint}</span> : null}
    </label>
  );
}

function Steps({ step }) {
  const names = ['Details', 'Upload', 'Review & pay', 'Launch'];
  return (
    <ol className="steps" aria-label="Progress">
      {names.map((n, i) => (
        <li key={n} className={i === step ? 'on' : i < step ? 'done' : ''}>
          <span className="steps-num">{i < step ? '✓' : i + 1}</span>
          {n}
        </li>
      ))}
    </ol>
  );
}

// ── 1. details ──
function DetailsForm({ collection, creatorWallet, onSaved, onCancel }) {
  const api = useApi();
  const [f, setF] = useState(collection ? formFrom(collection) : emptyForm());
  // Simple mode = one public phase. "Add mint phases" opens the full phase editor.
  const [advanced, setAdvanced] = useState(() => Boolean(collection && (collection.phases?.length > 1 || collection.phases?.[0]?.gate !== 'public')));
  const [touched, setTouched] = useState({});
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const writer = useWriter();

  // A new collection for something made in the AI Generator (/create?ai=…): start with its details.
  useEffect(() => {
    if (collection) return;
    const ai = new URLSearchParams(window.location.search).get('ai');
    if (!ai) return;
    api('/api/ai/projects?ready=1')
      .then((r) => {
        const p = r.projects.find((x) => x.id === ai);
        if (p) setF((x) => ({ ...x, name: x.name || p.name, description: x.description || p.description || '', symbol: x.symbol || p.symbol || '' }));
      })
      .catch(() => undefined);
  }, [collection, api]);

  async function writeDetails() {
    const ai = new URLSearchParams(window.location.search).get('ai');
    const r = await writer.write('collection', { name: f.name, description: f.description, ...(ai ? { projectId: ai } : {}) }, {
      title: 'Write the details with AI',
      text: 'The AI writes a name (if you have none yet), a symbol and a description. It uses your AI credits.',
      placeholder: 'pixel cats who run a candy shop',
    });
    if (!r) return;
    setF((x) => ({ ...x, name: x.name.trim() ? x.name : r.name || x.name, symbol: r.symbol || x.symbol, description: r.description || x.description }));
    setTouched((t) => ({ ...t, name: true, symbol: true, description: true }));
  }

  const existing = useMemo(() => new Set(Object.keys(collection?.allowlists ?? {}).map(Number)), [collection]);
  const { errors } = useMemo(() => validateCollection(toBody(f), { existingAllowlists: existing }), [f, existing]);
  const err = (key) => ((tried || touched[key]) && errors[key]) || '';
  const bad = (key) => (err(key) ? ' bad' : '');
  const touch = (key) => setTouched((t) => (t[key] ? t : { ...t, [key]: true }));

  const set = (key) => (e) => {
    const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setF((x) => ({ ...x, [key]: value }));
    touch(key);
  };
  const setPhase = (i, key) => (e) => {
    const value = e.target.value;
    setF((x) => ({ ...x, phases: x.phases.map((p, j) => (j === i ? { ...p, [key]: value } : p)) }));
    touch(`phases.${i}.${key === 'length' || key === 'unit' ? 'endAt' : key}`);
  };
  const setPayout = (i, key) => (e) => {
    const value = e.target.value;
    setF((x) => ({ ...x, payouts: x.payouts.map((p, j) => (j === i ? { ...p, [key]: value } : p)) }));
    touch(`payouts.${i}.${key}`);
    touch('payouts');
  };

  function openPhases() {
    // Opens the phase editor with the one phase there is; "Add phase" adds more when needed.
    setAdvanced(true);
  }
  function closePhases() {
    setAdvanced(false);
    setF((x) => ({ ...x, phases: [{ ...x.phases[0], name: 'Public', gate: 'public', walletLimit: '', supplyCap: '' }] }));
  }
  function addPhase() {
    // The next phase starts when the previous one ends, so give the previous one an end if it has none.
    setF((x) => {
      const last = x.phases[x.phases.length - 1];
      const phases = String(last.length ?? '').trim() ? x.phases : [...x.phases.slice(0, -1), { ...last, length: '1', unit: 'days' }];
      return { ...x, phases: [...phases, newPhase(x.phases.length)] };
    });
  }
  function removePhase(i) {
    setF((x) => ({ ...x, phases: x.phases.filter((_, j) => j !== i) }));
  }
  function addPayout() {
    setF((x) => ({
      ...x,
      payouts: x.payouts.length ? [...x.payouts, { wallet: '', pct: '' }] : [{ wallet: collection?.creator ?? creatorWallet ?? '', pct: '100' }, { wallet: '', pct: '' }],
    }));
  }
  function removePayout(i) {
    setF((x) => ({ ...x, payouts: x.payouts.filter((_, j) => j !== i) }));
  }
  async function loadCsv(i, e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    setF((x) => ({ ...x, phases: x.phases.map((p, j) => (j === i ? { ...p, allowlist: text } : p)) }));
    touch(`phases.${i}.allowlist`);
  }

  async function save(e) {
    e.preventDefault();
    setTried(true);
    if (Object.keys(errors).length) {
      setError('Fix the fields marked in red.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const body = toBody(f);
      const r = collection ? await api(`/api/collections/${collection.id}`, { method: 'PATCH', body }) : await api('/api/collections', { method: 'POST', body });
      if (!collection) refreshMe(); // a new creator: the Dashboard now shows in the menus
      onSaved(r.collection);
    } catch (er) {
      setError(er.message);
    } finally {
      setBusy(false);
    }
  }

  const payoutSum = f.payouts.reduce((s, p) => s + (Number(p.pct) || 0), 0);

  return (
    <form className="stack" onSubmit={save} noValidate>
      <div className="card stack">
        <div className="row between wrap gap-s">
          <h2 className="section-title">Collection</h2>
          <WriteButton onClick={writeDetails}>Write with AI</WriteButton>
        </div>
        <div className="grid2">
          <Field label="Name" hint="Up to 32 characters" error={err('name')}>
            <input className={`input${bad('name')}`} value={f.name} onChange={set('name')} onBlur={() => touch('name')} />
          </Field>
          <Field label="Symbol (optional)" hint="Letters and numbers, up to 10" error={err('symbol')}>
            <input className={`input${bad('symbol')}`} value={f.symbol} onChange={set('symbol')} />
          </Field>
        </div>
        <Field label="Description" error={err('description')}>
          <textarea className={`input area${bad('description')}`} value={f.description} onChange={set('description')} rows={4} />
        </Field>
        <div className="grid2">
          <Field label="Website (optional)" error={err('website')}>
            <input className={`input${bad('website')}`} value={f.website} onChange={set('website')} placeholder="https://" />
          </Field>
          <Field label="X (optional)" error={err('x')}>
            <input className={`input${bad('x')}`} value={f.x} onChange={set('x')} placeholder="@yourname or https://x.com/yourname" />
          </Field>
          <Field label="Royalty on resales (%)" hint="Paid to your payout wallets on every resale" error={err('royaltyPct')}>
            <input className={`input${bad('royaltyPct')}`} type="number" min="0" step="0.1" inputMode="decimal" value={f.royaltyPct} onChange={set('royaltyPct')} />
          </Field>
        </div>
        <LinksEditor links={f.links} onChange={(links) => setF((x) => ({ ...x, links }))} err={err} touch={touch} />
        <p className="note small">You can change the description and all links any time after launch from your dashboard.</p>
        <div className="stack tight">
          <span className="label">NFT standard</span>
          <div className="standard-grid" role="radiogroup" aria-label="NFT standard">
            {STANDARD_OPTIONS.map((o) => (
              <label key={o.value} className={`standard-card${f.standard === o.value ? ' on' : ''}`}>
                <input
                  type="radio"
                  name="standard"
                  value={o.value}
                  checked={f.standard === o.value}
                  onChange={() => {
                    setF((x) => {
                      // Legacy is always random; coming back to Core or Compressed from Legacy restores the default, Buyers pick.
                      const mintMode = o.value === 'legacy' ? 'random' : x.standard === 'legacy' ? 'pick' : x.mintMode;
                      return { ...x, standard: o.value, mintMode, hidden: o.value === 'compressed' || mintMode === 'pick' ? false : x.hidden };
                    });
                    touch('hidden');
                    touch('mintMode');
                  }}
                />
                <span className="row between">
                  <strong>{o.title}</strong>
                  {o.tag && <span className="tag">{o.tag}</span>}
                </span>
                <span className="note small">{o.text}</span>
              </label>
            ))}
          </div>
        </div>
        {f.standard !== 'legacy' && (
          <div className="stack tight">
            <span className="label">Which NFT does a buyer get?</span>
            <div className="standard-grid two" role="radiogroup" aria-label="Which NFT does a buyer get">
              {MINT_MODE_OPTIONS.map((o) => (
                <label key={o.value} className={`standard-card${f.mintMode === o.value ? ' on' : ''}`}>
                  <input
                    type="radio"
                    name="mintMode"
                    value={o.value}
                    checked={f.mintMode === o.value}
                    onChange={() => {
                      setF((x) => ({ ...x, mintMode: o.value, hidden: o.value === 'pick' ? false : x.hidden }));
                      touch('mintMode');
                    }}
                  />
                  <strong>{o.title}</strong>
                  <span className="note small">{o.text}</span>
                </label>
              ))}
            </div>
            {err('mintMode') && <p className="error small">{err('mintMode')}</p>}
          </div>
        )}
        {f.standard !== 'compressed' && f.mintMode !== 'pick' && f.pricing !== 'curve' && (
          <label className="check-row">
            <input type="checkbox" checked={f.hidden} onChange={set('hidden')} />
            <span>
              <strong>Hidden mint</strong>
              <span className="note small block">Everyone sees placeholder art (hidden.png in your zip, or the collection image) until you reveal. It reveals automatically when the mint ends, or whenever you click Reveal.</span>
            </span>
          </label>
        )}
      </div>

      <div className="card stack">
        <h2 className="section-title">Pricing</h2>
        <div className="standard-grid two" role="radiogroup" aria-label="Pricing">
          {PRICING_OPTIONS.map((o) => (
            <label key={o.value} className={`standard-card${f.pricing === o.value ? ' on' : ''}`}>
              <input
                type="radio"
                name="pricing"
                value={o.value}
                checked={f.pricing === o.value}
                onChange={() => {
                  setF((x) => ({ ...x, pricing: o.value, hidden: o.value === 'curve' ? false : x.hidden }));
                  touch('pricing');
                }}
              />
              <span className="row between">
                <strong>{o.title}</strong>
                {o.tag && <span className="tag">{o.tag}</span>}
              </span>
              <span className="note small">{o.text}</span>
            </label>
          ))}
        </div>
        {f.pricing === 'curve' && (
          <>
            <div className="grid2">
              <Field label="Starting price (USD)" hint="What the first NFT costs" error={err('curveStartUsd')}>
                <input className={`input${bad('curveStartUsd')}`} type="number" min="0.01" step="0.01" inputMode="decimal" value={f.curveStartUsd} onChange={set('curveStartUsd')} />
              </Field>
              <Field label="Price step (%)" hint="Each NFT adds this much of the starting price" error={err('curveStepPct')}>
                <input className={`input${bad('curveStepPct')}`} type="number" min="0.01" step="0.01" inputMode="decimal" value={f.curveStepPct} onChange={set('curveStepPct')} />
              </Field>
            </div>
            <CurvePreview startUsd={f.curveStartUsd} stepPct={f.curveStepPct} />
          </>
        )}
        {err('pricing') && <p className="field-error">{err('pricing')}</p>}
      </div>

      {!advanced && (
        <div className="card stack">
          <h2 className="section-title">Mint</h2>
          <p className="note">Everyone can mint. Buyers pay in ${symbol} at the live price.</p>
          <div className="grid2">
            {f.pricing !== 'curve' && (
              <Field label="Price (USD)" hint="0 = free" error={err('phases.0.priceUsd')}>
                <input className={`input${bad('phases.0.priceUsd')}`} type="number" min="0" step="0.01" inputMode="decimal" value={f.phases[0].priceUsd} onChange={setPhase(0, 'priceUsd')} />
              </Field>
            )}
            <Field label="Per wallet (optional)" hint="Empty = no limit" error={err('maxPerWallet')}>
              <input className={`input${bad('maxPerWallet')}`} type="number" min="1" step="1" value={f.maxPerWallet} onChange={set('maxPerWallet')} />
            </Field>
            <Field label="Starts (optional)" hint="Empty = as soon as your collection is live" error={err('phases.0.startAt')}>
              <input className={`input${bad('phases.0.startAt')}`} type="datetime-local" value={f.phases[0].startAt} onChange={setPhase(0, 'startAt')} />
            </Field>
            <Field label="Ends after (optional)" hint="Empty = stays open until sold out or you end it" error={err('phases.0.endAt')}>
              <span className="row tight-row">
                <input className={`input grow${bad('phases.0.endAt')}`} type="number" min="0" step="any" value={f.phases[0].length} onChange={setPhase(0, 'length')} placeholder="Never" />
                <select className="input unit" value={f.phases[0].unit} onChange={setPhase(0, 'unit')}>
                  <option value="hours">hours</option>
                  <option value="days">days</option>
                </select>
              </span>
            </Field>
          </div>
          {errors.phases && tried && <p className="field-error">{errors.phases}</p>}
          <button type="button" className="btn ghost" onClick={openPhases}>
            Add mint phases
          </button>
          <p className="note small">Phases let you run allowlists, holder-only mints or different prices at different times.</p>
        </div>
      )}

      {advanced && (
      <div className="card stack">
        <div className="row between">
          <h2 className="section-title">Mint phases</h2>
          <span className="note small">
            {f.phases.length} / {MAX_PHASES}
          </span>
        </div>
        <p className="note">Each phase has its own time, price, limit and who can mint. Phases can overlap. Buyers pay in ${symbol} at the live price.</p>
        <Field label="Max per wallet, all phases (optional)" hint="Empty = no overall limit" error={err('maxPerWallet')}>
          <input className={`input${bad('maxPerWallet')}`} type="number" min="1" step="1" value={f.maxPerWallet} onChange={set('maxPerWallet')} />
        </Field>
        {errors.phases && (tried || Object.keys(touched).some((k) => k.startsWith('phases'))) && <p className="field-error">{errors.phases}</p>}
        {f.phases.map((p, i) => {
          const k = (s) => `phases.${i}.${s}`;
          return (
            <div key={i} className="phase-card stack">
              <div className="row between">
                <strong>Phase {i + 1}</strong>
                {f.phases.length > 1 && (
                  <button type="button" className="link-btn" onClick={() => removePhase(i)}>
                    Remove
                  </button>
                )}
              </div>
              <div className="grid2">
                <Field label="Name" error={err(k('name'))}>
                  <input className={`input${bad(k('name'))}`} value={p.name} onChange={setPhase(i, 'name')} />
                </Field>
                <Field label="Who can mint">
                  <select className="input" value={p.gate} onChange={setPhase(i, 'gate')}>
                    {Object.entries(GATE_LABELS).map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Starts" hint={i === 0 ? 'Empty = as soon as your collection is live' : 'Empty = right after the previous phase'} error={err(k('startAt'))}>
                  <input className={`input${bad(k('startAt'))}`} type="datetime-local" value={p.startAt} onChange={setPhase(i, 'startAt')} />
                </Field>
                <Field label="Lasts" hint="Empty = no end" error={err(k('endAt'))}>
                  <span className="row tight-row">
                    <input className={`input grow${bad(k('endAt'))}`} type="number" min="0" step="any" value={p.length} onChange={setPhase(i, 'length')} placeholder="Never" />
                    <select className="input unit" value={p.unit} onChange={setPhase(i, 'unit')}>
                      <option value="hours">hours</option>
                      <option value="days">days</option>
                    </select>
                  </span>
                </Field>
                {f.pricing !== 'curve' && (
                  <Field label="Price (USD)" hint="0 = free" error={err(k('priceUsd'))}>
                    <input className={`input${bad(k('priceUsd'))}`} type="number" min="0" step="0.01" inputMode="decimal" value={p.priceUsd} onChange={setPhase(i, 'priceUsd')} />
                  </Field>
                )}
                <Field label="Per wallet (optional)" hint="Empty = no limit in this phase" error={err(k('walletLimit'))}>
                  <input className={`input${bad(k('walletLimit'))}`} type="number" min="1" step="1" value={p.walletLimit} onChange={setPhase(i, 'walletLimit')} />
                </Field>
                <Field label="Phase supply (optional)" hint="Most NFTs this phase can sell" error={err(k('supplyCap'))}>
                  <input className={`input${bad(k('supplyCap'))}`} type="number" min="1" step="1" value={p.supplyCap} onChange={setPhase(i, 'supplyCap')} />
                </Field>
                {p.gate === 'nft' && (
                  <Field label="NFT collection address" hint="Holders of any NFT in this collection can mint" error={err(k('gateCollection'))}>
                    <input className={`input mono${bad(k('gateCollection'))}`} value={p.gateCollection} onChange={setPhase(i, 'gateCollection')} spellCheck={false} />
                  </Field>
                )}
                {p.gate === 'token' && (
                  <Field label={`Minimum $${symbol} held (USD)`} hint="Checked live when they mint" error={err(k('gateMinUsd'))}>
                    <input className={`input${bad(k('gateMinUsd'))}`} type="number" min="1" step="1" value={p.gateMinUsd} onChange={setPhase(i, 'gateMinUsd')} />
                  </Field>
                )}
              </div>
              {p.gate === 'allowlist' && (
                <div className="stack tight">
                  <span className="label">Allowlist</span>
                  {p.allowlist == null ? (
                    <p className="note small">
                      {collection?.allowlists?.[i] ? `${collection.allowlists[i]} wallets saved.` : 'No wallets saved yet.'}{' '}
                      <button type="button" className="link-btn" onClick={() => setF((x) => ({ ...x, phases: x.phases.map((q, j) => (j === i ? { ...q, allowlist: '' } : q)) }))}>
                        Replace the list
                      </button>
                    </p>
                  ) : (
                    <>
                      <textarea
                        className={`input area mono${bad(k('allowlist'))}`}
                        rows={5}
                        value={p.allowlist}
                        onChange={setPhase(i, 'allowlist')}
                        placeholder={'One wallet or .sol name per line\nAdd ,3 after it to give it its own limit'}
                        spellCheck={false}
                      />
                      <div className="row between">
                        <label className="btn ghost small-btn">
                          Upload CSV
                          <input type="file" accept=".csv,.txt,text/csv,text/plain" onChange={(e) => loadCsv(i, e)} hidden />
                        </label>
                        <span className="note small">{p.allowlist.split(/\r?\n/).filter((l) => l.trim()).length} lines</span>
                      </div>
                    </>
                  )}
                  {err(k('allowlist')) && <span className="field-error">{err(k('allowlist'))}</span>}
                </div>
              )}
            </div>
          );
        })}
        {f.phases.length < MAX_PHASES && (
          <button type="button" className="btn ghost" onClick={addPhase}>
            Add a phase
          </button>
        )}
        {f.phases.length === 1 && (
          <button type="button" className="link-btn" onClick={closePhases}>
            Go back to one simple mint for everyone
          </button>
        )}
      </div>
      )}

      <div className="card stack">
        <h2 className="section-title">Mint money</h2>
        {!f.payouts.length ? (
          <p className="note">
            All mint money goes to your wallet.{' '}
            <button type="button" className="link-btn" onClick={addPayout}>
              Split it with your team
            </button>
          </p>
        ) : (
          <>
            <p className="note">Shares of every mint (whole percentages, adding up to 100). Royalties are split the same way.</p>
            {f.payouts.map((p, i) => (
              <div key={i} className={`payout-row${i === 0 ? ' first' : ''}`}>
                <Field label={i === 0 ? 'Wallet' : ''} error={err(`payouts.${i}.wallet`)}>
                  <input className={`input mono${bad(`payouts.${i}.wallet`)}`} value={p.wallet} onChange={setPayout(i, 'wallet')} spellCheck={false} placeholder="Wallet address or .sol name" />
                  <NameHint value={p.wallet} />
                </Field>
                <Field label={i === 0 ? 'Share %' : ''} error={err(`payouts.${i}.pct`)}>
                  <input className={`input${bad(`payouts.${i}.pct`)}`} type="number" min="1" max="100" step="1" value={p.pct} onChange={setPayout(i, 'pct')} />
                </Field>
                <button type="button" className="link-btn payout-x" onClick={() => removePayout(i)} aria-label="Remove wallet">
                  Remove
                </button>
              </div>
            ))}
            <div className="row between">
              {f.payouts.length < MAX_PAYOUTS ? (
                <button type="button" className="link-btn" onClick={() => setF((x) => ({ ...x, payouts: [...x.payouts, { wallet: '', pct: '' }] }))}>
                  Add a wallet
                </button>
              ) : (
                <span />
              )}
              <span className={`note small${payoutSum !== 100 ? ' warn-text' : ''}`}>Total {payoutSum}%</span>
            </div>
            {err('payouts') && <p className="field-error">{err('payouts')}</p>}
          </>
        )}
        <Field label="Referral reward (% of mint price)" hint="Anyone can share your mint link and earn this share of each mint they bring, paid from your side. 0 = off." error={err('referralPct')}>
          <input className={`input${bad('referralPct')}`} type="number" min="0" max={MAX_REFERRAL_PCT} step="0.5" value={f.referralPct} onChange={set('referralPct')} />
        </Field>
        <label className="check-row protected-row">
          <input type="checkbox" checked={f.escrow} onChange={set('escrow')} />
          <span>
            <strong>
              <ShieldIcon /> Protected launch
            </strong>
            <span className="note small block">
              Candybook holds your share of the mint money and pays it to you in two halves: when the mint ends, and 14 days later. Buyers see a Protected badge on your collection, so they know you
              can&apos;t take the money and run.
            </span>
          </span>
        </label>
      </div>

      {error && <p className="error">{error}</p>}
      <div className="row">
        {onCancel && (
          <button type="button" className="btn ghost grow" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        )}
        <button type="submit" className="btn primary grow" disabled={busy}>
          {busy ? 'Saving…' : collection ? 'Save' : 'Continue'}
        </button>
      </div>
      {writer.ui}
    </form>
  );
}

// ── banner (after the collection is created, any time) ──
export function BannerCard({ collection, onChanged }) {
  const upload = useUpload();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function send(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const ext = file.name.split('.').pop();
    setBusy(true);
    setError('');
    try {
      const r = await upload(`/api/upload/${collection.id}?kind=banner&ext=${encodeURIComponent(ext)}`, file);
      onChanged(r.collection);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card stack">
      <h2 className="section-title">Banner</h2>
      {collection.banner ? <Img className="banner-preview" src={collection.banner} alt="" /> : <p className="note">No banner yet. Add banner.png to your zip, or upload one here.</p>}
      <label className="btn ghost">
        {busy ? 'Uploading…' : collection.banner ? 'Change banner' : 'Upload banner'}
        <input type="file" accept="image/*" onChange={send} hidden disabled={busy} />
      </label>
      <p className="note small">Wide image, about 1500 × 500. Shown at the top of your collection page.</p>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

// ── 2. upload ──
/** Collections made in the AI generator with a zip ready: attach one instead of uploading. */
function AiZipPick({ collection, onChanged }) {
  const api = useApi();
  const [list, setList] = useState(null);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    api('/api/ai/projects?ready=1')
      .then((r) => {
        setList(r.projects);
        const want = new URLSearchParams(window.location.search).get('ai');
        setPick(r.projects.find((p) => p.id === want)?.id ?? r.projects[0]?.id ?? '');
      })
      .catch(() => setList([]));
  }, [api]);
  if (!list?.length) return null;
  async function use() {
    setBusy(true);
    setError('');
    try {
      await api(`/api/ai/projects/${pick}/action`, { method: 'POST', body: { action: 'attach', collectionId: collection.id } });
      const r = await api(`/api/collections/${collection.id}`);
      onChanged(r.collection);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="card stack ai-launch">
      <h2 className="section-title">Use your AI collection</h2>
      <p className="note">Made it in the AI Generator? Use its zip here, no upload needed.</p>
      <div className="row wrap">
        <select className="input grow" value={pick} onChange={(e) => setPick(e.target.value)} aria-label="AI collection">
          {list.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {p.size.toLocaleString('en-US')} NFTs
            </option>
          ))}
        </select>
        <button type="button" className="btn primary" disabled={busy || !pick} onClick={use}>
          {busy ? 'Adding…' : 'Use this collection'}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

function UploadStep({ collection, onChanged, onEdit }) {
  const upload = useUpload();
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');

  async function sendZip(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/\.zip$/i.test(file.name)) return setError('Choose a .zip file');
    setError('');
    setProgress(0);
    try {
      const r = await upload(`/api/upload/${collection.id}?kind=zip`, file, setProgress);
      onChanged(r.collection);
    } catch (err) {
      setError(err.message);
    } finally {
      setProgress(null);
    }
  }

  const checking = collection.status === 'CHECKING';
  return (
    <div className="stack">
      {!checking && progress == null && <AiZipPick collection={collection} onChanged={onChanged} />}
      <div className="card stack">
        <div className="row between">
          <h2 className="section-title">Upload your collection</h2>
          <span className="row">
            <button type="button" className="link-btn" onClick={onEdit}>
              Edit details
            </button>
            <CancelCollection c={collection} onDone={() => (window.location.href = '/dashboard')} />
          </span>
        </div>
        <p className="note">One zip with every image and its metadata:</p>
        <pre className="code">{`images/0.png  images/1.png  ...   (any image format)
metadata/0.json  metadata/1.json  ...
collection.png   your collection image
banner.png       optional: wide banner for your page
hidden.png       optional: placeholder art for a hidden mint`}</pre>
        <p className="note small">Each metadata file needs a &quot;name&quot; (up to 32 characters) and can have &quot;description&quot; and &quot;attributes&quot;. Numbering starts at 0 with no gaps.</p>
        {progress != null ? (
          <div className="stack tight">
            <LaunchScene stage="upload" />
            <div className="bar">
              <span style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
            <p className="note small">Uploading… {Math.round(progress * 100)}%</p>
          </div>
        ) : checking ? (
          <div className="stack tight">
            <LaunchScene stage="check" />
            <div className="bar busy">
              <span />
            </div>
            <p className="note small">Checking your zip…</p>
          </div>
        ) : (
          <label className="btn primary">
            {collection.status === 'INVALID' ? 'Upload a fixed zip' : 'Choose zip'}
            <input type="file" accept=".zip,application/zip" onChange={sendZip} hidden />
          </label>
        )}
        {collection.status === 'INVALID' && collection.statusMessage && (
          <div className="error">
            <p className="err-title">Please fix these and upload again:</p>
            <ul className="err-list">
              {collection.statusMessage.split('\n').map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </div>
        )}
        {collection.status === 'DRAFT' && collection.statusMessage && <p className="warn">{collection.statusMessage}</p>}
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

function PhaseSummary({ phases, curve = false }) {
  return (
    <ul className="list">
      {phases.map((p) => (
        <li key={p.idx}>
          <span>
            <strong>{phases.length === 1 && p.gate === 'public' ? 'Public mint' : p.name}</strong> · {GATE_LABELS[p.gate]}
            {p.gate === 'token' ? ` ($${p.gateMinUsd}+)` : ''}
            <span className="note small block">
              {new Date(p.startAt).toLocaleString()} → {p.endAt ? new Date(p.endAt).toLocaleString() : 'no end (open until sold out)'}
              {p.walletLimit ? ` · ${p.walletLimit} per wallet` : ''}
              {p.supplyCap ? ` · ${p.supplyCap} max` : ''}
            </span>
          </span>
          <span>{curve ? 'Curve' : p.priceUsd ? usd(p.priceUsd) : 'Free'}</span>
        </li>
      ))}
    </ul>
  );
}

// ── 3. review + pay ──
function ReviewStep({ collection, preview, wallet, onPaid, onEdit, onReupload, onChanged }) {
  const api = useApi();
  const [quote, setQuote] = useState(null);
  const [error, setError] = useState('');
  const flow = useTxFlow(wallet, {
    prepareUrl: `/api/collections/${collection.id}/pay`,
    submitUrl: `/api/collections/${collection.id}/pay/submit`,
  });

  const loadQuote = useCallback(() => {
    setError('');
    api(`/api/collections/${collection.id}/quote`)
      .then((r) => setQuote(r.quote))
      .catch((e) => setError(e.message));
  }, [api, collection.id]);
  useEffect(loadQuote, [loadQuote]);
  // Prices move: re-quote every 20 seconds while the creator is looking at it (not while paying).
  const paying = flow.stage !== 'idle' || flow.busy;
  useEffect(() => {
    if (paying) return undefined;
    const t = setInterval(loadQuote, 20_000);
    return () => clearInterval(t);
  }, [loadQuote, paying]);

  const toUsd = (l) => (quote ? usd((Number(l) / 1e9) * quote.solPriceUsd) : '');

  return (
    <div className="stack">
      <div className="card stack">
        <div className="row between">
          <h2 className="section-title">{collection.name}</h2>
          <span className="row">
            <button type="button" className="link-btn" onClick={onEdit}>
              Edit details
            </button>
            <button type="button" className="link-btn" onClick={onReupload}>
              Upload again
            </button>
            <CancelCollection c={collection} onDone={() => (window.location.href = '/dashboard')} />
          </span>
        </div>
        <div className="row wrap gap-s">
          <span className="pill-s">{collection.supply.toLocaleString()} items</span>
          <span className="pill-s">{STANDARD_OPTIONS.find((o) => o.value === collection.standard)?.title ?? 'Metaplex Core'}</span>
          <span className="pill-s">{collection.mintMode === 'pick' ? 'Buyers pick' : 'Random NFT'}</span>
          {collection.escrow && (
            <span className="pill-s protected-pill">
              <ShieldIcon /> Protected
            </span>
          )}
          {collection.pricing === 'curve' && (
            <span className="pill-s">
              Bonding curve · {usd(collection.curveStartUsd)} + {collection.curveStepPct}% per NFT
            </span>
          )}
          <span className="pill-s">{collection.royaltyPct}% royalty</span>
          <span className="pill-s">{collection.maxPerWallet ? `${collection.maxPerWallet} per wallet overall` : 'No overall wallet limit'}</span>
          {collection.hiddenMint && <span className="pill-s">Hidden until reveal</span>}
          {collection.referralPct > 0 && <span className="pill-s">{collection.referralPct}% referral reward</span>}
        </div>
        <div className="thumbs">
          {collection.image && (
            <figure className="thumb cover">
              <Img src={collection.image} alt="Collection" />
              <figcaption>Collection</figcaption>
            </figure>
          )}
          {collection.hiddenMint && collection.hiddenImage && (
            <figure className="thumb cover">
              <Img src={collection.hiddenImage} alt="Placeholder" />
              <figcaption>Before reveal</figcaption>
            </figure>
          )}
          {preview.map((p) => (
            <figure key={p.idx} className="thumb">
              <Img src={p.image} alt={p.name} loading="lazy" />
              <figcaption>{p.name}</figcaption>
            </figure>
          ))}
        </div>
        <h3 className="label">Phases</h3>
        <PhaseSummary phases={collection.phases} curve={collection.pricing === 'curve'} />
        {collection.payouts?.length > 1 && (
          <>
            <h3 className="label">Mint money</h3>
            <ul className="list">
              {collection.payouts.map((p) => (
                <li key={p.wallet}>
                  <span className="mono">{p.wallet}</span>
                  <span>{p.pct}%</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      {!collection.banner && <BannerCard collection={collection} onChanged={onChanged} />}

      <div className="card stack">
        <h2 className="section-title">What the launch costs</h2>
        {!quote && !error && <Loader small label="Working out today's prices" />}
        {quote && (
          <table className="cost">
            <tbody>
              <tr>
                <td>Permanent storage ({quote.supply.toLocaleString()} images + metadata)</td>
                <td>{sol(quote.storageLamports)} SOL</td>
              </tr>
              {BigInt(quote.rentLamports) > 0n && (
                <tr>
                  <td>
                    {quote.standard === 'compressed' ? (
                      <>Compressed NFT storage (holds up to {(2 ** quote.tree.depth).toLocaleString()} NFTs)</>
                    ) : (
                      <>
                        Candy Machine rent <span className="tag">refunded</span>
                      </>
                    )}
                  </td>
                  <td>{sol(quote.rentLamports)} SOL</td>
                </tr>
              )}
              <tr>
                <td>{quote.standard === 'legacy' ? 'Collection NFT + lookup table rent' : quote.standard === 'compressed' ? 'Collection + lookup table rent' : 'Collection account rent'}</td>
                <td>{sol(quote.collectionRentLamports)} SOL</td>
              </tr>
              {quote.hidden && (
                <tr>
                  <td>Reveal ({quote.revealTxs.toLocaleString()} transactions)</td>
                  <td>{sol(quote.revealLamports)} SOL</td>
                </tr>
              )}
              <tr>
                <td>Network fees to deploy and close ({quote.txCount} transactions)</td>
                <td>{sol(quote.networkFeesLamports)} SOL</td>
              </tr>
              <tr>
                <td>
                  Buffer for price changes <span className="tag">unused part refunded</span>
                </td>
                <td>{sol(quote.bufferLamports)} SOL</td>
              </tr>
              <tr className="total">
                <td>SOL deposit</td>
                <td>
                  {sol(quote.depositLamports)} SOL <span className="note small">≈ {toUsd(quote.depositLamports)}</span>
                </td>
              </tr>
              <tr className="total">
                <td>Platform fee</td>
                <td>
                  {quote.launchFeeTokens} ${symbol} <span className="note small">≈ {usd(quote.launchFeeUsd)}</span>
                </td>
              </tr>
            </tbody>
          </table>
        )}
        {quote && (
          <p className="note small">
            Live prices: 1 SOL ≈ {usd(quote.solPriceUsd)} · 1 ${symbol} ≈ ${Number(quote.tokenPriceUsd).toPrecision(3)} · updated{' '}
            {new Date(quote.quotedAt).toLocaleTimeString()}. The SOL amounts are rent, storage and fees, priced in SOL, so they don&apos;t move with the SOL price; the dollar values and the
            launch fee in ${symbol} do. You pay the prices at the moment you sign.
          </p>
        )}
        {quote && (
          <p className="note small">
            When the mint closes (sold out or time&apos;s up), {quote.rentRefundable ? 'the Candy Machine rent and ' : ''}any unused SOL come{quote.rentRefundable ? '' : 's'} back to your wallet automatically. Keep about 0.01 SOL extra for the network fee of this payment.
          </p>
        )}
        {error && <p className="error">{error}</p>}
        {flow.stage === 'idle' && quote && (
          <button type="button" className="btn primary" disabled={flow.busy} onClick={flow.prepare}>
            {flow.busy ? 'Preparing…' : 'Pay and launch'}
          </button>
        )}
        <TxSteps flow={flow} actionLabel="Pay" doneText="Paid! Your launch is starting." onDone={onPaid} />
        {flow.stage === 'idle' && quote && (
          <button type="button" className="link-btn" onClick={loadQuote}>
            Refresh prices
          </button>
        )}
      </div>
    </div>
  );
}

// ── 4. progress ──
// Legacy always mints from a Candy Machine; Core only when the NFT is random; compressed never.
const usesCandyMachine = (c) => c.standard === 'legacy' || (c.standard === 'core' && c.mintMode !== 'pick');

function ProgressStep({ collection, onChanged }) {
  const live = DONE.includes(collection.status);
  const labels = {
    PAID: 'Getting storage ready',
    UPLOADING: 'Uploading images and metadata to storage',
    DEPLOYING: usesCandyMachine(collection) ? 'Deploying your Candy Machine on Solana' : 'Deploying your collection on Solana',
  };
  const pct = collection.progressTotal ? Math.min(100, Math.round((collection.progress / collection.progressTotal) * 100)) : 0;
  return (
    <div className="stack">
      <div className="card stack center-text">
        {live ? (
          <>
            <LaunchScene stage="live" />
            <p className="done-text">{collection.name} is live!</p>
            <div className="row center-row">
              <a className="btn primary" href={`/c/${collection.slug}`}>
                Open your collection page
              </a>
              <a className="btn ghost" href={`/dashboard/${collection.id}`}>
                Manage
              </a>
            </div>
          </>
        ) : (
          <>
            <LaunchScene stage={collection.status === 'DEPLOYING' ? 'deploy' : 'upload'} pct={pct} />
            <h2 className="section-title">{labels[collection.status] ?? 'Working…'}</h2>
            <div className="bar wide">
              <span style={{ width: `${collection.status === 'PAID' ? 2 : pct}%` }} />
            </div>
            <p className="note">{collection.status === 'PAID' ? 'Starting…' : `${pct}%`}</p>
            {collection.statusMessage && <p className="warn">{collection.statusMessage}</p>}
            <p className="note small">This runs on our side; you can close this page and check back from your dashboard. Big collections take a while.</p>
          </>
        )}
      </div>
      {!collection.banner && <BannerCard collection={collection} onChanged={onChanged} />}
    </div>
  );
}

export default function CreateWizard() {
  const me = useMe();
  const api = useApi();
  const [collection, setCollection] = useState(null);
  const [preview, setPreview] = useState([]);
  const [editing, setEditing] = useState(false);
  const [reupload, setReupload] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const idRef = useRef(null);

  const load = useCallback(
    async (id) => {
      try {
        const r = await api(`/api/collections/${id}`);
        setCollection(r.collection);
        setPreview(r.preview);
        return r.collection;
      } catch (e) {
        setError(e.message);
        return null;
      }
    },
    [api]
  );

  useEffect(() => {
    if (!me.authenticated) return;
    const id = new URLSearchParams(window.location.search).get('id');
    if (id) {
      idRef.current = id;
      setLoading(true);
      load(id).finally(() => setLoading(false));
    }
  }, [me.authenticated, load]);

  // Poll while the server is working on it.
  const status = collection?.status;
  useEffect(() => {
    if (!collection || !['CHECKING', ...SETUP, 'ENDING'].includes(status)) return;
    const t = setInterval(() => load(collection.id), 3000);
    return () => clearInterval(t);
  }, [collection, status, load]);

  function saved(c) {
    setCollection(c);
    setEditing(false);
    if (!idRef.current) {
      idRef.current = c.id;
      const ai = new URLSearchParams(window.location.search).get('ai');
      window.history.replaceState(null, '', `/create?id=${c.id}${ai ? `&ai=${encodeURIComponent(ai)}` : ''}`);
    }
    load(c.id);
  }

  if (!me.ready) return <Loader page />;
  if (!me.authenticated) {
    return (
      <SignInCard title="Sign in to launch a collection" text="Upload your art, set your price and go live on Solana." />
    );
  }
  if (!me.wallet) {
    return me.error ? (
      <p className="error center-note">{me.error}</p>
    ) : (
      <Loader page label="Setting up your wallet" />
    );
  }
  if (loading) return <Loader page label="Loading your collection" />;
  if (error && !collection) return <p className="error">{error}</p>;

  const s = collection?.status;
  const step = !collection || editing ? 0 : ['DRAFT', 'CHECKING', 'INVALID'].includes(s) || reupload ? 1 : s === 'READY' ? 2 : 3;

  return (
    <div className="stack">
      <Steps step={step} />
      {step === 0 && <DetailsForm collection={collection} creatorWallet={me.wallet} onSaved={saved} onCancel={collection ? () => setEditing(false) : null} />}
      {step === 1 && (
        <UploadStep
          collection={collection}
          onChanged={(c) => {
            setReupload(false);
            setCollection(c);
          }}
          onEdit={() => setEditing(true)}
        />
      )}
      {step === 2 && (
        <ReviewStep
          collection={collection}
          preview={preview}
          wallet={me.wallet}
          onPaid={() => load(collection.id)}
          onEdit={() => setEditing(true)}
          onReupload={() => setReupload(true)}
          onChanged={setCollection}
        />
      )}
      {step === 3 && <ProgressStep collection={collection} onChanged={setCollection} />}
    </div>
  );
}
