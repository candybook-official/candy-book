'use client';

import { useCallback, useEffect, useState } from 'react';
import { useApi, useConfirm } from '../client';
import Loader from '../Loader';
import CopyButton from '../CopyButton';

// Admin > AI generator: price multiplier and smallest top-up, the AI vault, totals, and every model (on / off).

const usd = (n) => `$${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const per = (m) => (m.unitPrice == null ? '—' : `$${Number(m.unitPrice).toFixed(m.unitPrice < 0.01 ? 4 : 3)} / ${m.unit || '?'}`);

export default function AiAdmin() {
  const api = useApi();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [filters, setFilters] = useState({ q: '', category: '', state: 'priced', unit: '', feature: '', sort: 'cheap' });
  const setF = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));
  const [form, setForm] = useState(null);
  const [confirm, confirmUi] = useConfirm();

  const qs = new URLSearchParams(filters).toString();
  const load = useCallback(
    () =>
      api(`/api/admin/ai?${qs}`)
        .then((d) => {
          setData(d);
          setForm((f) => f ?? { ...d.settings });
        })
        .catch((e) => setError(e.message)),
    [api, qs]
  );
  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);
  // Follow a running sync.
  const syncing = Boolean(data?.sync?.running);
  useEffect(() => {
    if (!syncing) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [syncing, load]);

  async function send(body) {
    setBusy(true);
    setError('');
    setMsg('');
    try {
      const d = await api(`/api/admin/ai?${qs}`, { method: 'POST', body });
      setData(d);
      if (body.action === 'settings') setForm({ ...d.settings });
      if (d.note) setMsg(d.note);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (error && !data) return <p className="error">{error}</p>;
  if (!data) return <Loader label="Loading the AI generator" />;
  const t = data.totals;
  const v = data.vault;
  return (
    <div className="stack">
      <section className="card stack gap-s">
        <h2 className="section-title">Setup</h2>
        <p className="note small">
          {data.configured ? '✓' : '✗'} <code>FAL_KEY</code> {data.configured ? 'set' : 'missing in .env.local'}
        </p>
        <p className="note small">
          {v.address ? '✓' : '✗'} AI vault {v.address ? '' : `(${v.error}). Run: npm run wallets -- AI_VAULT`}
        </p>
        {v.address && (
          <div className="field">
            <span className="label">AI vault address (receives every credit top-up)</span>
            <span className="row gap-s">
              <code className="break">{v.address}</code>
              <CopyButton text={v.address} />
            </span>
            <span className="note small">{v.error ? v.error : `Holds ${v.tokens} $${v.symbol} (≈ ${usd(v.usd)}) and ${v.sol.toFixed(4)} SOL`}</span>
          </div>
        )}
      </section>

      <section className="card stack gap-s">
        <h2 className="section-title">Money</h2>
        <div className="raffle-grid">
          <p className="note">
            Top-ups: <b>{t.topups}</b> · {usd(t.toppedUpUsd)}
          </p>
          <p className="note">
            Charged for runs: <b>{usd(t.chargedUsd)}</b>
          </p>
          <p className="note">
            Provider cost: <b>{usd(t.providerCostUsd)}</b>
          </p>
          <p className="note">
            Unspent credits: <b>{usd(t.unspentUsd)}</b>
          </p>
        </div>
        <p className="note small">
          Runs now: {data.jobs.queued} waiting, {data.jobs.running} running · last 24h: {data.jobs.doneDay} done, {data.jobs.failedDay} failed (refunded)
        </p>
      </section>

      {form && (
        <section className="card stack gap-s">
          <h2 className="section-title">Settings</h2>
          <div className="raffle-grid">
            <label className="field">
              <span className="label">Price multiplier (× provider price)</span>
              <input className="input" inputMode="decimal" value={form.multiplier} onChange={(e) => setForm({ ...form, multiplier: e.target.value.replace(/[^0-9.]/g, '') })} />
            </label>
            <label className="field">
              <span className="label">Smallest top-up (USD)</span>
              <input className="input" inputMode="decimal" value={form.minTopupUsd} onChange={(e) => setForm({ ...form, minTopupUsd: e.target.value.replace(/[^0-9.]/g, '') })} />
            </label>
          </div>
          <label className="field">
            <span className="label">Background removal model (for trait layers when the chosen model can&apos;t make transparent images)</span>
            <input className="input mono" value={form.cutoutModel} onChange={(e) => setForm({ ...form, cutoutModel: e.target.value.trim() })} placeholder="e.g. fal-ai/birefnet (empty: key out a green background for free)" />
          </label>
          <label className="field">
            <span className="label">Upscale model (the optional “Upscale” step for collections; empty: no upscaling)</span>
            <input className="input mono" value={form.upscaleModel ?? ''} onChange={(e) => setForm({ ...form, upscaleModel: e.target.value.trim() })} placeholder="e.g. fal-ai/esrgan" />
          </label>
          <label className="field">
            <span className="label">Style trainer (empty: the first trainer switched on)</span>
            <input className="input mono" value={form.trainerModel} onChange={(e) => setForm({ ...form, trainerModel: e.target.value.trim() })} placeholder="e.g. fal-ai/flux-lora-fast-training" />
          </label>
          <div className="raffle-grid">
            <label className="field">
              <span className="label">AI writer model (fills in names, descriptions, prompts and NFT metadata)</span>
              <input className="input mono" value={form.writerModel ?? ''} onChange={(e) => setForm({ ...form, writerModel: e.target.value.trim() })} placeholder="google/gemini-2.5-flash" />
              <span className="note small">Any text model id the provider routes, e.g. google/gemini-2.5-flash. It must read images too (for NFT metadata).</span>
            </label>
            <label className="field">
              <span className="label">Most one writer use can cost a user (USD)</span>
              <input className="input" inputMode="decimal" value={form.writerMaxUsd ?? ''} onChange={(e) => setForm({ ...form, writerMaxUsd: e.target.value.replace(/[^0-9.]/g, '') })} />
              <span className="note small">Held when it starts; whatever isn&apos;t used (provider cost × multiplier) is given back.</span>
            </label>
          </div>
          <button type="button" className="btn primary" disabled={busy} onClick={() => send({ action: 'settings', ...form })}>
            Save settings
          </button>
        </section>
      )}

      <section className="card stack gap-s">
        <div className="row between wrap gap-s">
          <h2 className="section-title">Models</h2>
          <span className="row wrap gap-s">
            <button type="button" className="btn ghost small" disabled={busy || syncing} onClick={() => send({ action: 'sync' })}>
              {syncing ? 'Syncing…' : 'Sync models and prices'}
            </button>
          </span>
        </div>
        <p className="note small">
          {data.counts.total} models · {data.counts.enabled} on · {data.counts.priceable} can be priced
          {data.counts.synced ? ` · synced ${new Date(data.counts.synced).toLocaleString()}` : ' · never synced: press Sync'}. Models billed by running time can&apos;t be priced before a run and stay off.
        </p>
        {syncing ? (
          <p className="note">
            Syncing in the background ({data.sync.stage === 'prices' ? 'reading prices' : `${data.sync.found} models so far`}). This takes a few minutes; you can leave this page.
          </p>
        ) : (
          data.sync?.result && (
            <p className={data.sync.result.errors?.length ? 'warn' : 'note'}>
              Last sync: {data.sync.result.synced} models, {data.sync.result.priced} can be priced.
              {data.sync.result.errors?.length ? ` Problems: ${data.sync.result.errors.join('; ')}` : ''}
            </p>
          )
        )}
        {msg && <p className="note">{msg}</p>}
        {error && <p className="error">{error}</p>}
        <div className="ai-filters">
          <input className="input" placeholder="Search name, id or description" value={filters.q} onChange={setF('q')} aria-label="Search models" />
          <label className="field">
            <span className="label">Show</span>
            <select className="input" value={filters.state} onChange={setF('state')}>
              <option value="">Every model</option>
              <option value="priced">Can be priced</option>
              <option value="priced-off">Can be priced, off</option>
              <option value="on">On</option>
              <option value="off">Off</option>
              <option value="unpriced">Can&apos;t be priced</option>
            </select>
          </label>
          <label className="field">
            <span className="label">Type</span>
            <select className="input" value={filters.category} onChange={setF('category')}>
              <option value="">All types</option>
              <option value="text-to-image">Text to image</option>
              <option value="image-to-image">Image to image</option>
              <option value="training">Style trainers</option>
            </select>
          </label>
          <label className="field">
            <span className="label">Billed per</span>
            <select className="input" value={filters.unit} onChange={setF('unit')}>
              <option value="">Any unit</option>
              {(data.units ?? []).map((u) => (
                <option key={u.unit} value={u.unit}>
                  {u.unit} ({u.priced}/{u.count})
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">Can</span>
            <select className="input" value={filters.feature} onChange={setF('feature')}>
              <option value="">Anything</option>
              <option value="text">Make from a prompt only</option>
              <option value="images">Take images (edit, remix)</option>
              <option value="transparent">Make transparent images</option>
              <option value="styles">Use creator styles</option>
            </select>
          </label>
          <label className="field">
            <span className="label">Sort by</span>
            <select className="input" value={filters.sort} onChange={setF('sort')}>
              <option value="cheap">Cheapest first</option>
              <option value="dear">Most expensive first</option>
              <option value="unit">Unit, then price</option>
              <option value="name">Name A–Z</option>
              <option value="maker">Maker</option>
              <option value="type">Type</option>
              <option value="on">On first</option>
            </select>
          </label>
        </div>
        <div className="row between wrap gap-s">
          <p className="note small">
            Showing {data.shown?.total ?? data.models.length} · {data.shown?.on ?? 0} on · {data.shown?.priced ?? 0} can be priced
          </p>
          <span className="ai-bulk">
            <button
              type="button"
              className="btn primary small"
              disabled={busy || !data.shown?.priced}
              onClick={async () => (await confirm({ title: `Switch on ${data.shown.priced} models?`, text: 'Every model in this list that can be priced will be offered to users.', ok: 'Switch on' })) && send({ action: 'all', enabled: true })}
            >
              Switch on all shown
            </button>
            <button
              type="button"
              className="btn ghost small"
              disabled={busy || !data.shown?.on}
              onClick={async () => (await confirm({ title: `Switch off ${data.shown.on} models?`, text: 'Users can’t use the models in this list until you switch them on again.', ok: 'Switch off', danger: true })) && send({ action: 'all', enabled: false })}
            >
              Switch off all shown
            </button>
          </span>
        </div>
        <div className="market-table card">
          {data.models.map((m) => (
            <div key={m.id} className="ai-adm-row">
              <span className="ai-adm-info">
                <b>{m.name}</b>
                <span className="note small mono ai-adm-id">{m.id}</span>
                <span className="ai-tags">
                  <span className="ai-tag">{m.category}</span>
                  {m.transparent && <span className="ai-tag">Transparent</span>}
                  {m.takesLoras && <span className="ai-tag">Styles</span>}
                  {m.takesImages && <span className="ai-tag">Takes images</span>}
                </span>
              </span>
              <span className="ai-adm-price">
                <span className="note small">Cost {per(m)}</span>
                <b className="small">Users pay {m.unitPrice && m.priceable ? `$${(m.unitPrice * (data.settings.multiplier || 3)).toFixed(3)} / ${m.unit}` : '—'}</b>
              </span>
              <button
                type="button"
                className={`btn small ai-adm-toggle ${m.enabled ? 'primary' : 'ghost'}`}
                disabled={busy || (!m.enabled && !m.priceable)}
                onClick={() => send({ action: 'toggle', id: m.id, enabled: !m.enabled })}
                title={!m.priceable ? "Can't be priced before a run" : ''}
              >
                {m.enabled ? 'On' : 'Off'}
              </button>
            </div>
          ))}
          {!data.models.length && <p className="note admin-row">No models. Press Sync.</p>}
        </div>
      </section>
      {confirmUi}
    </div>
  );
}
