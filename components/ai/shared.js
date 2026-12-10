'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, TxSteps, symbol, useApi, useMe, useTxFlow, useUpload } from '../client';
import { usdText } from '../../lib/ai/pricing';

// Pieces shared by the AI studio and the collection builder.

export const money = (micro) => usdText(micro);

/** Uploads image files to /api/upload/ai. Returns [{ file, url }]. */
export function useAiUpload() {
  const upload = useUpload();
  return useCallback(
    async (files, onProgress) => {
      const out = [];
      const list = [...files];
      for (let i = 0; i < list.length; i++) {
        const f = list[i];
        if (!/^image\//.test(f.type)) throw new Error(`${f.name} isn't an image`);
        if (f.size > 25 * 1024 * 1024) throw new Error(`${f.name} is larger than 25 MB`);
        out.push(await upload('/api/upload/ai', f, (p) => onProgress?.((i + p) / list.length)));
      }
      return out;
    },
    [upload]
  );
}

/** Keeps a function called every `ms` while `on`. */
export function usePoll(fn, ms, on) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => ref.current(), ms);
    return () => clearInterval(t);
  }, [ms, on]);
}

/** A square image tile (checkerboard behind transparent art), or a spinner / error while it isn't there. */
export function Tile({ url, pending, error, caption, picked, onClick, children, alt = '' }) {
  return (
    <figure className={`ai-tile${picked ? ' picked' : ''}`}>
      <div className="ai-img" onClick={onClick} role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined} style={onClick ? { cursor: 'pointer' } : undefined}>
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt={alt} loading="lazy" />
        ) : pending ? (
          <span className="ai-spin" aria-label="Making it" />
        ) : (
          <span className={`ai-wait${error ? ' bad' : ''}`}>{error ? 'Failed (credits returned)' : 'Not made yet'}</span>
        )}
      </div>
      {caption && <figcaption title={caption}>{caption}</figcaption>}
      {children}
    </figure>
  );
}

/** Pick (upload) one or more images; shows them with a remove button. `value` = file paths. */
export function ImagePick({ value, onChange, multiple = false, max = 10, label = 'Add image', urls: known }) {
  const upload = useAiUpload();
  const [added, setUrls] = useState({});
  const urls = { ...(known ?? {}), ...added };
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  const list = (Array.isArray(value) ? value : value ? [value] : []).filter(Boolean);

  async function add(e) {
    const files = [...(e.target.files ?? [])].slice(0, multiple ? Math.max(0, max - list.length) : 1);
    e.target.value = '';
    if (!files.length) return;
    setError('');
    setBusy(0);
    try {
      const got = await upload(files, setBusy);
      setUrls((u) => ({ ...u, ...Object.fromEntries(got.map((g) => [g.file, g.url])) }));
      const next = multiple ? [...list, ...got.map((g) => g.file)] : got[0].file;
      onChange(next);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  }
  const remove = (f) => onChange(multiple ? list.filter((x) => x !== f) : '');
  return (
    <div className="stack tight">
      {list.length > 0 && (
        <div className="ai-grid small">
          {list.map((f) => (
            <Tile key={f} url={urls[f]} caption={urls[f] ? '' : 'Image'}>
              <button type="button" className="link-btn small" onClick={() => remove(f)}>
                Remove
              </button>
            </Tile>
          ))}
        </div>
      )}
      {(multiple ? list.length < max : !list.length) && (
        <label className="btn ghost small">
          {busy != null ? `Uploading… ${Math.round(busy * 100)}%` : label}
          <input type="file" accept="image/*" multiple={multiple} onChange={add} hidden disabled={busy != null} />
        </label>
      )}
      {error && <p className="error small">{error}</p>}
    </div>
  );
}

const MAIN = new Set(['prompt', 'image_size', 'aspect_ratio', 'num_images', 'resolution']);

function FieldInput({ f, value, set }) {
  if (f.type === 'text') return <textarea className="input area" rows={f.key === 'prompt' ? 4 : 2} maxLength={f.maxLength || 4000} value={value ?? ''} onChange={(e) => set(e.target.value)} />;
  if (f.type === 'string') return <input className="input" maxLength={f.maxLength || 4000} value={value ?? ''} onChange={(e) => set(e.target.value)} />;
  if (f.type === 'integer' || f.type === 'number') {
    return (
      <input
        className="input"
        inputMode={f.type === 'integer' ? 'numeric' : 'decimal'}
        value={value ?? ''}
        placeholder={f.default != null ? String(f.default) : ''}
        onChange={(e) => set(e.target.value === '' ? undefined : e.target.value.replace(/[^0-9.-]/g, ''))}
      />
    );
  }
  if (f.type === 'boolean') {
    return (
      <label className="row gap-s">
        <input type="checkbox" checked={Boolean(value ?? f.default)} onChange={(e) => set(e.target.checked)} />
        <span className="note small">{value ?? f.default ? 'On' : 'Off'}</span>
      </label>
    );
  }
  if (f.type === 'enum') {
    return (
      <select className="input" value={value ?? f.default ?? ''} onChange={(e) => set(e.target.value)}>
        {f.default == null && <option value="">Default</option>}
        {f.options.map((o) => (
          <option key={o} value={o}>
            {o.replace(/_/g, ' ')}
          </option>
        ))}
      </select>
    );
  }
  if (f.type === 'size') {
    const custom = value && typeof value === 'object';
    return (
      <div className="stack tight">
        <select className="input" value={custom ? '__custom' : value ?? (typeof f.default === 'string' ? f.default : '')} onChange={(e) => set(e.target.value === '__custom' ? { width: 1024, height: 1024 } : e.target.value || undefined)}>
          {typeof f.default !== 'string' && <option value="">Default</option>}
          {f.options.map((o) => (
            <option key={o} value={o}>
              {o.replace(/_/g, ' ')}
            </option>
          ))}
          {f.custom && <option value="__custom">Custom size</option>}
        </select>
        {custom && (
          <div className="row gap-s">
            <input className="input" inputMode="numeric" aria-label="Width" value={value.width} onChange={(e) => set({ ...value, width: e.target.value.replace(/\D/g, '') })} />
            <span>×</span>
            <input className="input" inputMode="numeric" aria-label="Height" value={value.height} onChange={(e) => set({ ...value, height: e.target.value.replace(/\D/g, '') })} />
          </div>
        )}
      </div>
    );
  }
  if (f.type === 'image') return <ImagePick value={value} onChange={set} />;
  if (f.type === 'images') return <ImagePick value={value ?? []} onChange={set} multiple max={f.max || 10} label="Add images" />;
  return null;
}

/** The model's inputs as a form. `hide` = keys this screen fills itself. */
export function ModelFields({ fields, value, onChange, hide = [], after = {} }) {
  const [more, setMore] = useState(false);
  const shown = fields.filter((f) => !hide.includes(f.key));
  const main = shown.filter((f) => MAIN.has(f.key) || f.required || f.type === 'image' || f.type === 'images');
  const rest = shown.filter((f) => !main.includes(f));
  const set = (k) => (v) => onChange({ ...value, [k]: v });
  const one = (f) => (
    <div className="field" key={f.key}>
      <span className="label">
        {f.label || f.key}
        {f.required ? ' *' : ''}
      </span>
      <FieldInput f={f} value={value?.[f.key]} set={set(f.key)} />
      {after[f.key]}
      {f.description && f.key !== 'prompt' && <span className="note small">{f.description.slice(0, 160)}</span>}
    </div>
  );
  return (
    <div className="stack gap-s">
      {main.map(one)}
      {rest.length > 0 && (
        <>
          <button type="button" className="link-btn" onClick={() => setMore((m) => !m)} aria-expanded={more}>
            {more ? '− Fewer settings' : `+ More settings (${rest.length})`}
          </button>
          {more && rest.map(one)}
        </>
      )}
    </div>
  );
}

/** Drops empty values so the model's own defaults apply. */
export function cleanValues(v) {
  return Object.fromEntries(Object.entries(v ?? {}).filter(([, x]) => x !== undefined && x !== '' && !(Array.isArray(x) && !x.length)));
}

function ModelRow({ m, on, onClick, action }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag {...(onClick ? { type: 'button', role: 'option', 'aria-selected': on, onClick } : {})} className={`ai-model${on ? ' on' : ''}`}>
      {m.thumbnail ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={m.thumbnail} alt="" loading="lazy" />
      ) : (
        <span className="ai-model-dot" />
      )}
      <span className="ai-model-info">
        <span className="ai-model-name">{m.name}</span>
        <span className="ai-model-meta">
          {m.category === 'image-to-image' && <span className="ai-tag">Edits images</span>}
          {m.transparent && <span className="ai-tag">Transparent</span>}
          {m.takesLoras && <span className="ai-tag">Styles</span>}
          <span className="ai-model-price">{m.price}</span>
        </span>
      </span>
      {action}
    </Tag>
  );
}

/** The chosen model as one row with Change; Change opens the searchable list. */
export function ModelPicker({ models, value, onPick, filter }) {
  const model = models.find((m) => m.id === value);
  const [open, setOpen] = useState(!model);
  if (model && !open) {
    return (
      <div className="stack tight">
        <ModelRow
          m={model}
          on
          action={
            <button type="button" className="btn ghost small ai-change" onClick={() => setOpen(true)}>
              Change
            </button>
          }
        />
      </div>
    );
  }
  return (
    <div className="stack tight">
      <ModelList
        models={models}
        value={value}
        filter={filter}
        onPick={(m) => {
          onPick(m);
          setOpen(false);
        }}
      />
      {model && (
        <button type="button" className="link-btn small" style={{ alignSelf: 'flex-start' }} onClick={() => setOpen(false)}>
          Keep {model.name}
        </button>
      )}
    </div>
  );
}

/** A searchable list of models. */
export function ModelList({ models, value, onPick, filter }) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const list = models.filter(
    (m) => (!cat || m.category === cat) && (!q || `${m.name} ${m.id}`.toLowerCase().includes(q.toLowerCase())) && (!filter || filter(m))
  );
  const cats = [...new Set(models.map((m) => m.category))];
  return (
    <div className="stack tight">
      <div className="ai-search">
        <input className="input" placeholder="Search models" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search models" />
        {cats.length > 1 && (
          <select className="input" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Type">
            <option value="">All</option>
            {cats.map((c) => (
              <option key={c} value={c}>
                {c.replace(/-/g, ' ')}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="ai-models" role="listbox" aria-label="Models">
        {list.map((m) => (
          <ModelRow key={m.id} m={m} on={value === m.id} onClick={() => onPick(m)} />
        ))}
        {!list.length && <p className="note small">No models match.</p>}
      </div>
    </div>
  );
}

/** "AI generator charges" line for a price (USD micro). */
export function CostLine({ quote, error, loading }) {
  if (error) return <p className="error small">{error}</p>;
  if (!quote) return loading ? <div className="ai-cost note small">Working out the price…</div> : null;
  return (
    <div className="ai-cost">
      <span>AI generator charges{quote.upTo ? ' (up to)' : ''}</span>
      <b>{money(quote.total)}</b>
    </div>
  );
}

const PICKS = [25, 50, 100, 250];

/** Buy AI credits with $CANDYBOOK (all of it goes to the AI vault). */
export function AddCredits({ minUsd = 25, onClose }) {
  const me = useMe();
  const [usdIn, setUsd] = useState(String(Math.max(minUsd, 25)));
  const flow = useTxFlow(me.wallet, { prepareUrl: '/api/ai/credits/prepare', submitUrl: '/api/ai/credits/submit' });
  const amount = Number(usdIn);
  const ok = Number.isFinite(amount) && amount >= minUsd;
  const done = flow.stage === 'done';
  return (
    <Modal title="Add AI credits" onClose={() => onClose(done)}>
      <div className="stack">
        {flow.stage === 'idle' && (
          <>
            <div className="ai-presets">
              {PICKS.filter((p) => p >= minUsd).map((p) => (
                <button key={p} type="button" className={`preset tab${Number(usdIn) === p ? ' on' : ''}`} onClick={() => setUsd(String(p))}>
                  ${p}
                </button>
              ))}
            </div>
            <label className="field">
              <span className="label">Amount (USD)</span>
              <input className="input" inputMode="decimal" value={usdIn} onChange={(e) => setUsd(e.target.value.replace(/[^0-9.]/g, ''))} />
            </label>
            <p className="note small">
              Paid in ${symbol} at the live price. The smallest top-up is ${minUsd}. Credits never expire and aren&apos;t refundable.
            </p>
            <button type="button" className="btn primary" disabled={flow.busy || !ok} onClick={() => flow.prepare({ usd: amount })}>
              {flow.busy ? 'Preparing…' : 'Continue'}
            </button>
          </>
        )}
        <TxSteps flow={flow} actionLabel="Pay" doneText="Done! Your AI credits are ready." onDone={() => onClose(true)} />
      </div>
    </Modal>
  );
}

/** Credits pill + Add credits button. */
export function CreditsBar({ balance, minUsd, onChanged }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <span className="ai-credits">
        <span className="note small">AI credits</span>
        <b>{money(balance ?? 0)}</b>
        <button type="button" className="btn primary small" onClick={() => setOpen(true)} data-umami-event="ai-add-credits">
          Add credits
        </button>
      </span>
      {open && (
        <AddCredits
          minUsd={minUsd}
          onClose={(changed) => {
            setOpen(false);
            if (changed) onChanged?.();
          }}
        />
      )}
    </>
  );
}

/** Asks before charging: the price, your credits, and Add credits when they don't cover it. */
export function useCharge() {
  const api = useApi();
  const [ask, setAsk] = useState(null);
  const run = useCallback(
    (quote, what) =>
      new Promise((resolve) => {
        setAsk({ quote, what, resolve });
      }),
    []
  );
  const close = (v) => {
    ask?.resolve(v);
    setAsk(null);
  };
  const [adding, setAdding] = useState(false);
  const [minUsd, setMinUsd] = useState(25);
  useEffect(() => {
    if (ask && !ask.quote.enough) api('/api/ai/credits').then((r) => setMinUsd(r.minTopupUsd)).catch(() => undefined);
  }, [ask, api]);
  const ui = ask ? (
    adding ? (
      <AddCredits
        minUsd={minUsd}
        onClose={() => {
          setAdding(false);
          close(false);
        }}
      />
    ) : (
      <Modal title={ask.what} onClose={() => close(false)}>
        <div className="stack">
          <CostLine quote={ask.quote} />
          {ask.quote.upTo && <p className="note small">Charged as it goes, only for what it uses. The rest stays in your credits.</p>}
          <p className="note small">Your AI credits: {money(ask.quote.balance)}</p>
          {!ask.quote.enough && <p className="warn">Not enough AI credits for this. Add credits first.</p>}
          <div className="row">
            <button type="button" className="btn ghost grow" onClick={() => close(false)}>
              Cancel
            </button>
            {ask.quote.enough ? (
              <button type="button" className="btn primary grow" onClick={() => close(true)} autoFocus>
                Go
              </button>
            ) : (
              <button type="button" className="btn primary grow" onClick={() => setAdding(true)}>
                Add credits
              </button>
            )}
          </div>
        </div>
      </Modal>
    )
  ) : null;
  return [run, ui];
}

// ── the AI writer ──

/** A small sparkle for the AI writer's buttons. */
export function Sparkle() {
  return (
    <svg className="ai-sparkle" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 2 Q13.2 10.8 22 12 Q13.2 13.2 12 22 Q10.8 13.2 2 12 Q10.8 10.8 12 2 Z" fill="currentColor" />
    </svg>
  );
}

/** "✦ Write with AI"-style button. */
export function WriteButton({ onClick, disabled, children = 'Write with AI', className = '' }) {
  return (
    <button type="button" className={`btn ghost small ai-write ${className}`.trim()} onClick={onClick} disabled={disabled}>
      <Sparkle />
      <span>{children}</span>
    </button>
  );
}

/**
 * The AI writer. `write(kind, payload, { title, text, placeholder, hint })` asks first (with an optional
 * note for the AI and what it can cost) and resolves the result, or null when cancelled.
 * `write(kind, payload, { direct: true })` runs straight away and throws on errors.
 */
export function useWriter() {
  const api = useApi();
  const [ask, setAsk] = useState(null);
  const [hint, setHint] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState(null);
  const [adding, setAdding] = useState(false);
  const [minUsd, setMinUsd] = useState(25);

  const loadInfo = useCallback(() => {
    api('/api/ai/write')
      .then(setInfo)
      .catch(() => undefined);
  }, [api]);

  const run = useCallback(
    async (kind, payload, note) => {
      const r = await api('/api/ai/write', { method: 'POST', body: { ...payload, kind, ...(note ? { hint: note } : {}) } });
      setInfo((i) => (i ? { ...i, balance: r.balance } : i));
      return r.result;
    },
    [api]
  );

  const write = useCallback(
    (kind, payload = {}, opts = {}) => {
      if (opts.direct) return run(kind, payload);
      loadInfo();
      return new Promise((resolve) => {
        setHint(opts.hint ?? '');
        setError('');
        setBusy(false);
        setAsk({ kind, payload, ...opts, resolve });
      });
    },
    [run, loadInfo]
  );

  useEffect(() => {
    if (ask && info && info.balance < info.max) api('/api/ai/credits').then((r) => setMinUsd(r.minTopupUsd)).catch(() => undefined);
  }, [ask, info, api]);

  const close = (v) => {
    ask?.resolve(v);
    setAsk(null);
    setBusy(false);
  };

  async function go() {
    setBusy(true);
    setError('');
    try {
      close(await run(ask.kind, ask.payload, hint.trim()));
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  const short = info && info.balance < info.max;
  const ui = ask ? (
    adding ? (
      <AddCredits
        minUsd={minUsd}
        onClose={() => {
          setAdding(false);
          loadInfo();
        }}
      />
    ) : (
      <Modal title={ask.title || 'Write with AI'} onClose={() => !busy && close(null)}>
        <div className="stack">
          {ask.text && <p className="note">{ask.text}</p>}
          {ask.askHint !== false && (
            <label className="field">
              <span className="label">Anything it should know? (optional)</span>
              <textarea
                className="input area"
                rows={2}
                maxLength={600}
                value={hint}
                onChange={(e) => setHint(e.target.value)}
                placeholder={ask.placeholder || 'cute candy creatures, pastel colors, a little spooky'}
                disabled={busy}
              />
            </label>
          )}
          {info ? (
            <>
              <div className="ai-cost">
                <span>AI generator charges (up to)</span>
                <b>{money(info.max)}</b>
              </div>
              <p className="note small">You only pay for what it uses; the rest stays in your credits. Your AI credits: {money(info.balance)}</p>
            </>
          ) : (
            <div className="ai-cost note small">Working out the price…</div>
          )}
          {short && <p className="warn">Not enough AI credits for this. Add credits first.</p>}
          {error && <p className="error">{error}</p>}
          <div className="row">
            <button type="button" className="btn ghost grow" onClick={() => close(null)} disabled={busy}>
              Cancel
            </button>
            {short ? (
              <button type="button" className="btn primary grow" onClick={() => setAdding(true)}>
                Add credits
              </button>
            ) : (
              <button type="button" className="btn primary grow ai-write-go" onClick={go} disabled={busy || !info} autoFocus>
                <Sparkle />
                <span>{busy ? 'Writing…' : 'Write'}</span>
              </button>
            )}
          </div>
        </div>
      </Modal>
    )
  ) : null;
  return { write, ui, info, loadInfo };
}
