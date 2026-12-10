'use client';

import { useCallback, useEffect, useState } from 'react';
import { Modal, useApi, useMe, usd } from './client';
import Img from './Img';
import Loader from './Loader';

/*
 * Small pieces for collection pages, the watchlist and the wallet: price alerts, "remind me when the mint
 * goes live", reporting a collection, and the portfolio card.
 */

const BELL = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 8a6 6 0 1 1 12 0c0 7 3 8.5 3 8.5H3S6 15 6 8" />
    <path d="M10 20a2.2 2.2 0 0 0 4 0" />
  </svg>
);

// ── price alerts ──

/** The alerts for one collection: the list (switch on / off, remove) and a form to add one. */
export function AlertsModal({ c, onClose }) {
  const api = useApi();
  const [alerts, setAlerts] = useState(null);
  const [kind, setKind] = useState('floor');
  const [price, setPrice] = useState('');
  const [rank, setRank] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api(`/api/alerts?c=${encodeURIComponent(c.id)}`)
      .then((d) => setAlerts(d.alerts))
      .catch((e) => setError(e.message));
  }, [api, c.id]);
  useEffect(() => load(), [load]);

  async function call(body) {
    setBusy(true);
    setError('');
    try {
      const d = await api('/api/alerts', { method: 'POST', body });
      if (body.action === 'add') {
        setAlerts(d.alerts);
        setPrice('');
        setRank('');
      } else load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const clean = (v, dec = true) => v.replace(dec ? /[^0-9.]/g : /[^0-9]/g, '').slice(0, 10);
  const ready = kind === 'floor' ? Number(price) > 0 : Number(rank) >= 1;
  return (
    <Modal title={`Alerts for ${c.name}`} onClose={onClose}>
      <div className="stack">
        <p className="note small">The bell tells you when it happens. Alerts also add the collection to your watchlist.</p>
        {!alerts ? (
          <Loader small label="Loading" />
        ) : alerts.length ? (
          <ul className="list alert-list">
            {alerts.map((a) => (
              <li key={a.id} className={a.active ? '' : 'off'}>
                <span className="small">
                  {a.kind === 'floor' ? (
                    <>
                      Floor at <strong>{usd(a.usd)}</strong> or less
                    </>
                  ) : (
                    <>
                      New listing of rank <strong>#{a.maxRank}</strong> or better{a.usd != null ? <> at {usd(a.usd)} or less</> : ''}
                    </>
                  )}
                  {!a.active && a.firedAt ? <span className="note"> · done</span> : !a.active ? <span className="note"> · off</span> : null}
                </span>
                <span className="row gap-xs">
                  <button type="button" className="btn ghost small-btn" disabled={busy} onClick={() => call({ action: 'switch', id: a.id, on: !a.active })}>
                    {a.active ? 'Pause' : 'Turn on'}
                  </button>
                  <button type="button" className="btn ghost small-btn" disabled={busy} onClick={() => call({ action: 'remove', id: a.id })} aria-label="Remove this alert">
                    ✕
                  </button>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="note small">No alerts yet.</p>
        )}
        <form
          className="stack alert-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) call({ action: 'add', collectionId: c.id, kind, usd: price || null, maxRank: kind === 'rank' ? rank : null });
          }}
        >
          <div className="row gap-xs" role="radiogroup" aria-label="Alert type">
            <button type="button" role="radio" aria-checked={kind === 'floor'} className={`btn small-btn grow ${kind === 'floor' ? 'primary' : 'ghost'}`} onClick={() => setKind('floor')}>
              Floor drops
            </button>
            <button type="button" role="radio" aria-checked={kind === 'rank'} className={`btn small-btn grow ${kind === 'rank' ? 'primary' : 'ghost'}`} onClick={() => setKind('rank')}>
              Rare listing
            </button>
          </div>
          {kind === 'rank' && (
            <label className="field">
              <span className="label">Rarity rank or better</span>
              <input className="input" inputMode="numeric" placeholder="e.g. 100" value={rank} onChange={(e) => setRank(clean(e.target.value, false))} />
            </label>
          )}
          <label className="field">
            <span className="label">{kind === 'floor' ? 'Tell me when the floor is at or below' : 'Price at or below (optional)'}</span>
            <span className="price-input">
              $<input className="input grow" inputMode="decimal" placeholder="0.00" value={price} onChange={(e) => setPrice(clean(e.target.value))} />
            </span>
          </label>
          {error && <p className="error">{error}</p>}
          <button type="submit" className="btn primary" disabled={!ready || busy}>
            {busy ? 'Saving…' : 'Add alert'}
          </button>
        </form>
      </div>
    </Modal>
  );
}

/** "Price alert" pill (collection pages, watchlist cards). */
export function AlertButton({ c, label = 'Price alert', className = 'pill-s watch-star' }) {
  const me = useMe();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => (me.authenticated ? setOpen(true) : me.login())} title="Get told when the price drops or a rare one is listed">
        {BELL}
        {label}
      </button>
      {open && <AlertsModal c={c} onClose={() => setOpen(false)} />}
    </>
  );
}

// ── mint reminders ──

/** "Remind me" for a mint that hasn't started (signing in first if needed). */
export function RemindButton({ collectionId, initial = null, className = 'pill-s watch-star' }) {
  const me = useMe();
  const api = useApi();
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!me.authenticated || initial != null) return;
    api(`/api/reminders?c=${encodeURIComponent(collectionId)}`)
      .then((d) => setOn(Boolean(d.reminder)))
      .catch(() => undefined);
  }, [me.authenticated, collectionId, api, initial]);
  async function toggle() {
    if (!me.authenticated) return me.login();
    setBusy(true);
    try {
      const d = await api('/api/reminders', { method: 'POST', body: { collectionId, on: !on } });
      setOn(Boolean(d.reminder));
    } catch {
      // stays as it was
    } finally {
      setBusy(false);
    }
  }
  return (
    <button type="button" className={`${className}${on ? ' on' : ''}`} onClick={toggle} disabled={busy} aria-pressed={Boolean(on)} title={on ? "We'll ping you when it goes live. Click to cancel." : 'Get a ping when the mint goes live'}>
      {BELL}
      {on ? 'Reminder set' : 'Remind me'}
    </button>
  );
}

// ── report ──

const REASONS = [
  ['copy', 'A copy of another collection'],
  ['scam', 'A scam or fake project'],
  ['stolen', 'Stolen art'],
  ['offensive', 'Offensive content'],
  ['other', 'Something else'],
];

/** "Report" link and its dialog. */
export function ReportButton({ c }) {
  const me = useMe();
  const api = useApi();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  async function send(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/api/reports', { method: 'POST', body: { collectionId: c.id, reason, details } });
      setDone(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button type="button" className="pill-s report-btn" onClick={() => (me.authenticated ? setOpen(true) : me.login())} title="Report this collection to Candybook">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 21V4M5 4h11l-2 4 2 4H5" />
        </svg>
        Report
      </button>
      {open && (
        <Modal title={`Report ${c.name}`} onClose={() => setOpen(false)}>
          {done ? (
            <div className="stack">
              <p>Thanks. The Candybook team will take a look.</p>
              <button type="button" className="btn primary" onClick={() => setOpen(false)}>
                Done
              </button>
            </div>
          ) : (
            <form className="stack" onSubmit={send}>
              <div className="stack tight" role="radiogroup" aria-label="What's wrong?">
                {REASONS.map(([k, label]) => (
                  <label key={k} className="row gap-s report-reason">
                    <input type="radio" name="reason" value={k} checked={reason === k} onChange={() => setReason(k)} />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
              <label className="field">
                <span className="label">Details {reason === 'other' ? '' : '(optional)'}</span>
                <textarea className="input area" rows={3} maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)} placeholder="Links to the original, what you noticed…" />
              </label>
              {error && <p className="error">{error}</p>}
              <div className="row">
                <button type="button" className="btn ghost grow" onClick={() => setOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn primary grow" disabled={!reason || busy || (reason === 'other' && !details.trim())}>
                  {busy ? 'Sending…' : 'Send report'}
                </button>
              </div>
            </form>
          )}
        </Modal>
      )}
    </>
  );
}

// ── portfolio ──

const pct = (n) => (n == null ? '' : `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`);

/** Wallet page: your NFTs valued at each collection's floor, with the change since yesterday. */
export function PortfolioCard() {
  const api = useApi();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api('/api/portfolio')
      .then(setData)
      .catch((e) => setError(e.message));
  }, [api]);
  if (error) return null;
  return (
    <div className="card stack portfolio">
      <div className="row between wrap gap-s">
        <p className="label">Your NFTs are worth</p>
        {data && <span className="note small">{data.nfts.toLocaleString()} NFTs at floor price</span>}
      </div>
      {!data ? (
        <Loader small label="Adding it up" />
      ) : (
        <>
          <div className="row wrap gap-s portfolio-total">
            <span className="big-num">{usd(data.totalUsd)}</span>
            {data.changePct != null && Math.abs(data.changeUsd) >= 0.005 && (
              <span className={`pill-s ${data.changeUsd >= 0 ? 'up' : 'down'}`}>
                {data.changeUsd >= 0 ? '▲' : '▼'} {usd(Math.abs(data.changeUsd))} ({pct(data.changePct)}) today
              </span>
            )}
          </div>
          {data.collections.length ? (
            <ul className="list portfolio-list">
              {data.collections.slice(0, 8).map((c) => (
                <li key={c.slug}>
                  <a className="portfolio-row" href={`/c/${c.slug}`}>
                    <span className="portfolio-pic">{c.image ? <Img src={c.image} alt="" /> : <span aria-hidden="true">🍬</span>}</span>
                    <span className="portfolio-name">
                      <strong>{c.name}</strong>
                      <span className="note small">
                        {c.count} × {c.floorUsd != null ? usd(c.floorUsd) : 'no floor'}
                        {c.listed ? ` · ${c.listed} listed` : ''}
                      </span>
                    </span>
                    <span className="portfolio-value">
                      <strong>{usd(c.valueUsd)}</strong>
                      {c.changePct != null && Math.abs(c.changePct) >= 0.05 && <span className={`note small ${c.changePct >= 0 ? 'up-text' : 'down-text'}`}>{pct(c.changePct)}</span>}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="note small">No Candybook NFTs in this wallet yet.</p>
          )}
        </>
      )}
    </div>
  );
}
