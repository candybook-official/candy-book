'use client';

import { useEffect, useState } from 'react';
import { short, symbol, useApi, usd } from './client';
import Loader from './Loader';

/*
 * Dashboard tools for a creator's collection: analytics, updates to holders, and building an allowlist
 * from a snapshot.
 */

const num = (n, max = 1) => Number(n ?? 0).toLocaleString('en-US', { maximumFractionDigits: max });
const hours = (h) => (h == null ? '—' : h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${num(h)} h` : `${num(h / 24)} days`);

/** A little bar chart (one bar per day). */
function Bars({ days, value, label }) {
  const max = Math.max(...days.map(value), 0);
  if (!days.length || max <= 0) return <p className="note small">No sales in the last 30 days.</p>;
  return (
    <div className="mini-bars" role="img" aria-label={label}>
      {days.map((d) => (
        <span key={d.day} title={`${d.day}: ${usd(value(d))}`} style={{ height: `${Math.max(4, (value(d) / max) * 100)}%` }} />
      ))}
    </div>
  );
}

export function CreatorAnalytics({ c }) {
  const api = useApi();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api(`/api/collections/${c.id}/analytics`)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [api, c.id]);
  return (
    <div className="card stack creator-stats">
      <h2 className="section-title">Analytics</h2>
      {error ? (
        <p className="error">{error}</p>
      ) : !data ? (
        <Loader small label="Counting holders" />
      ) : (
        <>
          <div className="stat-grid">
            <div>
              <span className="note small">Holders</span>
              <strong>{data.holders ? num(data.holders.holders, 0) : '—'}</strong>
              {data.holders?.unique != null && <span className="note small">{num(data.holders.unique * 100, 0)}% unique</span>}
            </div>
            <div>
              <span className="note small">Mint volume</span>
              <strong>{usd(data.mint.volumeUsd)}</strong>
              <span className="note small">{num(data.mint.minters, 0)} minters</span>
            </div>
            <div>
              <span className="note small">Secondary volume</span>
              <strong>{usd(data.secondary.volumeUsd)}</strong>
              <span className="note small">
                {num(data.secondary.sales, 0)} {data.secondary.sales === 1 ? 'sale' : 'sales'} · 7d {usd(data.secondary.volume7dUsd)}
              </span>
            </div>
            <div>
              <span className="note small">Royalties earned</span>
              <strong>{data.secondary.royaltyUsd != null ? usd(data.secondary.royaltyUsd) : '—'}</strong>
              {data.secondary.royaltyTokens != null && (
                <span className="note small">
                  {num(data.secondary.royaltyTokens, 0)} ${data.secondary.symbol ?? symbol}
                </span>
              )}
            </div>
            <div>
              <span className="note small">Minted first day</span>
              <strong>{num(data.mint.firstDay, 0)}</strong>
              <span className="note small">of {num(data.supply, 0)}</span>
            </div>
            <div>
              <span className="note small">{data.mint.soldOutHours != null ? 'Sold out in' : 'Mint speed'}</span>
              <strong>{data.mint.soldOutHours != null ? hours(data.mint.soldOutHours) : data.mint.perHour != null ? `${num(data.mint.perHour)}/h` : '—'}</strong>
              <span className="note small">
                {num(data.minted, 0)} / {num(data.supply, 0)} minted
              </span>
            </div>
          </div>
          <div className="stack tight">
            <span className="label">Secondary sales, last 30 days</span>
            <Bars days={data.secondary.daily} value={(d) => d.usd} label="Secondary volume per day" />
          </div>
          {data.holders && (
            <div className="grid2 creator-split">
              <div className="stack tight">
                <span className="label">How many each holder has</span>
                {data.holders.buckets.map((b) => {
                  const max = Math.max(...data.holders.buckets.map((x) => x.wallets), 1);
                  return (
                    <div key={b.label} className="hbar">
                      <span className="hbar-label">{b.label}</span>
                      <span className="hbar-track">
                        <span style={{ width: `${(b.wallets / max) * 100}%` }} />
                      </span>
                      <span className="hbar-n">{num(b.wallets, 0)}</span>
                    </div>
                  );
                })}
                {data.holders.inPool > 0 && <span className="note small">{num(data.holders.inPool, 0)} in the pool</span>}
              </div>
              <div className="stack tight">
                <span className="label">Top holders</span>
                <ol className="top-holders">
                  {data.holders.top.map((h) => (
                    <li key={h.wallet}>
                      <a href={`/u/${h.wallet}`}>{h.handle ? `@${h.handle}` : short(h.wallet)}</a>
                      <span className="note small">
                        {num(h.count, 0)} · {num(h.pct)}%
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function Announcements({ c }) {
  const api = useApi();
  const [list, setList] = useState(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  useEffect(() => {
    api(`/api/collections/${c.id}/announcements`)
      .then((d) => setList(d.announcements))
      .catch(() => setList([]));
  }, [api, c.id]);
  async function post(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const d = await api(`/api/collections/${c.id}/announcements`, { method: 'POST', body: { title, body, url } });
      setList(d.announcements);
      setTitle('');
      setBody('');
      setUrl('');
      setSent(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="card stack">
      <h2 className="section-title">Updates to holders</h2>
      <p className="note">Every holder with a Candybook account gets it in their notifications, and it shows on your collection page. Up to 3 a day.</p>
      <form className="stack" onSubmit={post}>
        <label className="field">
          <span className="label">Title</span>
          <input className="input" maxLength={120} value={title} onChange={(e) => (setTitle(e.target.value), setSent(false))} placeholder="Holder snapshot on Friday" />
        </label>
        <label className="field">
          <span className="label">Message (optional)</span>
          <textarea className="input area" rows={3} maxLength={1000} value={body} onChange={(e) => setBody(e.target.value)} />
        </label>
        <label className="field">
          <span className="label">Link (optional)</span>
          <input className="input" maxLength={300} value={url} onChange={(e) => setUrl(e.target.value.trim())} placeholder="https://…" />
        </label>
        {error && <p className="error">{error}</p>}
        {sent && <p className="note small">Sent. Holders get it within a minute or two.</p>}
        <button type="submit" className="btn primary" disabled={busy || title.trim().length < 3 || !c.collectionAddress}>
          {busy ? 'Posting…' : 'Post update'}
        </button>
      </form>
      {list?.length > 0 && (
        <ul className="list">
          {list.map((a) => (
            <li key={a.id} className="stack tight">
              <strong className="small">{a.title}</strong>
              <span className="note small">
                {new Date(a.at).toLocaleString()} · {a.sent ? `${num(a.sent, 0)} notified` : 'sending…'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function AllowlistSnapshot({ c, onDone }) {
  const api = useApi();
  const phases = (c.phases ?? []).filter((p) => p.gate === 'allowlist' && p.state !== 'ended');
  const [phase, setPhase] = useState(phases[0]?.idx ?? '');
  const [source, setSource] = useState('collection');
  const [from, setFrom] = useState('');
  const [minHeld, setMinHeld] = useState('1');
  const [limit, setLimit] = useState('');
  const [mode, setMode] = useState('add');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  async function run(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const d = await api(`/api/collections/${c.id}/allowlist-snapshot`, { method: 'POST', body: { phase, source, from, minHeld, walletLimit: limit || null, mode } });
      setResult(d);
      onDone?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="card stack">
      <h2 className="section-title">Allowlist from a snapshot</h2>
      {!phases.length ? (
        <p className="note">Add an allowlist phase to this collection first. Then you can fill it from another collection&apos;s holders or the DAO.</p>
      ) : (
        <form className="stack" onSubmit={run}>
          <p className="note">Adds every holder of another collection (or every wallet in the DAO&apos;s latest vote snapshot) to an allowlist phase.</p>
          <label className="field">
            <span className="label">Phase</span>
            <select className="input" value={phase} onChange={(e) => setPhase(Number(e.target.value))}>
              {phases.map((p) => (
                <option key={p.idx} value={p.idx}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <div className="row gap-xs" role="radiogroup" aria-label="Who">
            <button type="button" role="radio" aria-checked={source === 'collection'} className={`btn small-btn grow ${source === 'collection' ? 'primary' : 'ghost'}`} onClick={() => setSource('collection')}>
              Holders of a collection
            </button>
            <button type="button" role="radio" aria-checked={source === 'dao'} className={`btn small-btn grow ${source === 'dao' ? 'primary' : 'ghost'}`} onClick={() => setSource('dao')}>
              DAO snapshot
            </button>
          </div>
          {source === 'collection' && (
            <label className="field">
              <span className="label">Collection</span>
              <input className="input" value={from} onChange={(e) => setFrom(e.target.value)} placeholder="Candybook link, slug or collection address" />
            </label>
          )}
          <div className="grid2">
            <label className="field">
              <span className="label">Holding at least</span>
              <input className="input" inputMode="numeric" value={minHeld} onChange={(e) => setMinHeld(e.target.value.replace(/\D/g, '').slice(0, 5))} />
            </label>
            <label className="field">
              <span className="label">Mints each (optional)</span>
              <input className="input" inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value.replace(/\D/g, '').slice(0, 5))} placeholder="Phase limit" />
            </label>
          </div>
          <label className="row gap-s small">
            <input type="checkbox" checked={mode === 'replace'} onChange={(e) => setMode(e.target.checked ? 'replace' : 'add')} />
            Replace the phase&apos;s current allowlist (otherwise these are added to it)
          </label>
          {error && <p className="error">{error}</p>}
          {result && (
            <p className="note small">
              Done: {num(result.added, 0)} new wallets, {num(result.total, 0)} on {result.phase}&apos;s allowlist now.
            </p>
          )}
          <button type="submit" className="btn primary" disabled={busy || (source === 'collection' && !from.trim())}>
            {busy ? 'Taking the snapshot…' : 'Add to the allowlist'}
          </button>
        </form>
      )}
    </div>
  );
}

/** Collection page: the creator's latest updates (#updates). */
export function CollectionUpdates({ slug }) {
  const [list, setList] = useState(null);
  useEffect(() => {
    fetch(`/api/c/${encodeURIComponent(slug)}/updates`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => setList(d.announcements ?? []))
      .catch(() => setList([]));
  }, [slug]);
  if (!list?.length) return null;
  return (
    <section className="stack" id="updates">
      <h3 className="section-title">Updates from the creator</h3>
      <div className="updates">
        {list.map((a) => (
          <article key={a.id} className="update-card">
            <span className="note small">{new Date(a.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</span>
            <strong>{a.title}</strong>
            {a.body && <p className="note">{a.body}</p>}
            {a.url && (
              <a className="small" href={a.url} target="_blank" rel="noopener noreferrer nofollow">
                {a.url.replace(/^https:\/\//, '').slice(0, 60)}
              </a>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
