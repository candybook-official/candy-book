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
  const [filters, setFilters] = useState({ q: '', category: '', state: '' });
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
            <span className="label">Style trainer (empty: the first trainer switched on)</span>
            <input className="input mono" value={form.trainerModel} onChange={(e) => setForm({ ...form, trainerModel: e.target.value.trim() })} placeholder="e.g. fal-ai/flux-lora-fast-training" />
          </label>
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
            <button
              type="button"
              className="btn ghost small"
              disabled={busy}
              onClick={async () => (await confirm({ title: 'Switch on every model?', text: `Every model we can price${filters.category ? ` in ${filters.category}` : ''} will be offered to users.`, ok: 'Switch on' })) && send({ action: 'all', enabled: true, category: filters.category })}
            >
              All on
            </button>
            <button
              type="button"
              className="btn ghost small"
              disabled={busy}
              onClick={async () => (await confirm({ title: 'Switch off every model?', text: 'Users can’t generate until you switch some on again.', ok: 'Switch off', danger: true })) && send({ action: 'all', enabled: false, category: filters.category })}
            >
              All off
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
        <div className="row wrap gap-s">
          <input className="input grow" placeholder="Search" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} aria-label="Search models" />
          <select className="input" value={filters.category} onChange={(e) => setFilters({ ...filters, category: e.target.value })} aria-label="Category">
            <option value="">All types</option>
            <option value="text-to-image">Text to image</option>
            <option value="image-to-image">Image to image</option>
            <option value="training">Style trainers</option>
          </select>
          <select className="input" value={filters.state} onChange={(e) => setFilters({ ...filters, state: e.target.value })} aria-label="State">
            <option value="">Any</option>
            <option value="on">On</option>
            <option value="off">Off</option>
            <option value="unpriced">Can&apos;t be priced</option>
          </select>
        </div>
        <div className="market-table card">
          {data.models.map((m) => (
            <div key={m.id} className="admin-row">
              <span className="market-name">
                <b>{m.name}</b>
                <span className="note small mono"> {m.id}</span>
                <span className="ai-tags">
                  <span className="ai-tag">{m.category}</span>
                  {m.transparent && <span className="ai-tag">Transparent</span>}
                  {m.takesLoras && <span className="ai-tag">Styles</span>}
                  {m.takesImages && <span className="ai-tag">Takes images</span>}
                  {m.status === 'gone' && <span className="ai-tag">Removed</span>}
                </span>
              </span>
              <span className="row gap-s admin-actions">
                <span className="note small">{per(m)}</span>
                <span className="note small">Users pay {m.unitPrice && m.priceable ? `$${(m.unitPrice * (data.settings.multiplier || 3)).toFixed(3)}` : '—'}</span>
                <button
                  type="button"
                  className={`btn small ${m.enabled ? 'primary' : 'ghost'}`}
                  disabled={busy || (!m.enabled && !m.priceable)}
                  onClick={() => send({ action: 'toggle', id: m.id, enabled: !m.enabled })}
                  title={!m.priceable ? "Can't be priced before a run" : ''}
                >
                  {m.enabled ? 'On' : 'Off'}
                </button>
              </span>
            </div>
          ))}
          {!data.models.length && <p className="note admin-row">No models. Press Sync.</p>}
        </div>
      </section>
      {confirmUi}
    </div>
  );
}
