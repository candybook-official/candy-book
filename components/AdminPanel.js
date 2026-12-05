'use client';

import { useCallback, useEffect, useState } from 'react';
import { Modal, short, solscanAccount, useApi, useMe, usd } from './client';
import Pager from './Pager';
import Loader from './Loader';
import Img from './Img';
import VerifiedIcon from './VerifiedIcon';

// Admin panel: overview + server wallets, site mode (coming soon / live), collections (feature / verify / suspend), launches that need a
// look (retry), the transaction log, admin history and fee settings. The server checks admin rights on
// every call; this page only hides itself from everyone else.

const TABS = [
  ['overview', 'Overview'],
  ['site', 'Site'],
  ['collections', 'Collections'],
  ['launches', 'Launches'],
  ['logs', 'Logs'],
  ['api', 'API'],
  ['settings', 'Settings'],
  ['history', 'Admin history'],
];

function useView(view, params = {}, deps = []) {
  const api = useApi();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const qs = new URLSearchParams({ view, ...Object.fromEntries(Object.entries(params).filter(([, v]) => v !== '' && v != null).map(([k, v]) => [k, String(v)])) }).toString();
  const load = useCallback(() => {
    setError('');
    return api(`/api/admin?${qs}`)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [api, qs]);
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, ...deps]);
  return { data, error, reload: load };
}

const when = (at) => {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

function Stat({ label, value, sub }) {
  return (
    <div className="pool-stat">
      <span className="note small block">{label}</span>
      <span className="big">{value}</span>
      {sub && <span className="note small block">{sub}</span>}
    </div>
  );
}

function Overview() {
  const { data, error } = useView('overview');
  const w = useView('wallets');
  if (error) return <p className="error">{error}</p>;
  if (!data) return <Loader small label="Loading" />;
  const cs = data.collections;
  const launched = (cs.LIVE ?? 0) + (cs.ENDING ?? 0) + (cs.CLOSED ?? 0);
  const inSetup = Object.entries(cs)
    .filter(([s]) => !['LIVE', 'ENDING', 'CLOSED'].includes(s))
    .reduce((n, [, v]) => n + v, 0);
  const tokUsd = (t, u) => `${t}${u != null ? ` (${usd(u)})` : ''}`;
  return (
    <div className="stack">
      <div className="market-stats">
        <Stat label="Users" value={data.users.total.toLocaleString()} sub={`${data.users.today} new today`} />
        <Stat label="Collections live / ended" value={launched.toLocaleString()} sub={`${cs.LIVE ?? 0} live · ${inSetup} in setup`} />
        <Stat label="NFTs minted" value={data.mints.total.toLocaleString()} sub={`${data.mints.today} today · ${usd(data.mints.volumeUsd)}`} />
        <Stat label="Marketplace" value={usd(data.market.volumeUsd)} sub={`${data.market.sales} sales · ${data.poolTrades} pool trades`} />
      </div>
      <div className="market-stats">
        <Stat label={`Fees taken ($${data.symbol})`} value={data.fees.total} sub={data.fees.totalUsd != null ? `≈ ${usd(data.fees.totalUsd)} now` : null} />
        <Stat label="To the treasury" value={data.fees.treasury} sub={data.fees.treasuryUsd != null ? `≈ ${usd(data.fees.treasuryUsd)}` : null} />
        <Stat label="Burned" value={data.fees.burned} sub={data.fees.burnedUsd != null ? `≈ ${usd(data.fees.burnedUsd)}` : null} />
        <Stat label="Held in escrow" value={data.escrow.held} sub={`${data.escrow.open} Protected launches open`} />
      </div>
      {data.fees.byKind.length > 0 && (
        <div className="card stack">
          <h3 className="section-title">Fees by source</h3>
          <ul className="list">
            {data.fees.byKind.map((f) => (
              <li key={f.kind}>
                <span>
                  <strong>{{ mint: 'Mints', sale: 'Marketplace', pool: 'Pool', launch: 'Launch fees' }[f.kind] ?? f.kind}</strong>
                  <span className="note small block">{f.count.toLocaleString()} payments</span>
                </span>
                <span>{tokUsd(f.fee, f.feeUsd)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="card stack">
        <h3 className="section-title">Server wallets</h3>
        {w.error && <p className="error">{w.error}</p>}
        {!w.data ? (
          <Loader small label="Reading balances" />
        ) : (
          <ul className="list admin-wallets">
            {w.data.wallets.map((x) => (
              <li key={x.name}>
                <span>
                  <strong>{x.name}</strong>
                  <span className="note small block">{x.role}</span>
                  {x.missing ? (
                    <span className="error small block">Not set in .env.local</span>
                  ) : (
                    <a className="mono small" href={solscanAccount(x.address)} target="_blank" rel="noopener noreferrer">
                      {x.address}
                    </a>
                  )}
                </span>
                {!x.missing && (
                  <span className="admin-bal">
                    <span className={x.lowSol ? 'error' : ''}>{x.sol == null ? '—' : `${x.sol.toLocaleString(undefined, { maximumFractionDigits: 4 })} SOL`}</span>
                    <span className="note small block">{x.tokens == null ? '' : `${x.tokens} $${data.symbol}`}</span>
                    {x.lowSol && <span className="error small block">Low: top it up</span>}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function SuspendModal({ c, onClose }) {
  const api = useApi();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <Modal title={`Suspend ${c.name}`} onClose={() => onClose(false)}>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          try {
            await api('/api/admin', { method: 'POST', body: { action: 'flag', id: c.id, flag: 'suspended', on: true, reason } });
            onClose(true);
          } catch (err) {
            setError(err.message);
            setBusy(false);
          }
        }}
      >
        <p className="note">It disappears from explore, search and the marketplace, and minting and trading stop. Holders can still cancel their listings and offers.</p>
        <label className="field">
          <span className="label">Reason (shown on the collection page)</span>
          <input className="input" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Copies another project's art" autoFocus />
        </label>
        {error && <p className="error">{error}</p>}
        <div className="row">
          <button type="button" className="btn ghost grow" onClick={() => onClose(false)}>
            Cancel
          </button>
          <button type="submit" className="btn primary grow" disabled={busy || !reason.trim()}>
            {busy ? 'Suspending…' : 'Suspend'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function Collections() {
  const api = useApi();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [flag, setFlag] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [suspend, setSuspend] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(q.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);
  const { data, error: loadError, reload } = useView('collections', { q: query, status, flag, page, limit });
  const toggle = async (c, f, on) => {
    setBusy(`${c.id}:${f}`);
    setError('');
    try {
      await api('/api/admin', { method: 'POST', body: { action: 'flag', id: c.id, flag: f, on } });
      await reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };
  return (
    <div className="stack">
      <div className="row gap-s wrap">
        <input className="input market-search grow" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, slug, creator wallet, collection address or id" aria-label="Search collections" />
        <select className="input sort-select" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} aria-label="Status">
          <option value="">Any status</option>
          {(data?.statuses ?? []).map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select className="input sort-select" value={flag} onChange={(e) => (setFlag(e.target.value), setPage(1))} aria-label="Filter">
          <option value="">All</option>
          <option value="featured">Featured</option>
          <option value="verified">Verified</option>
          <option value="suspended">Suspended</option>
        </select>
      </div>
      {(error || loadError) && <p className="error">{error || loadError}</p>}
      {!data ? (
        <Loader small label="Loading collections" />
      ) : data.rows.length ? (
        <div className="market-table card">
          {data.rows.map((c) => (
            <div key={c.id} className="admin-row">
              <span className="market-name">
                {c.image ? <Img className="mini" src={c.image} alt="" /> : <span className="mini thumb-blank">🍬</span>}
                <span className="log-item">
                  <a href={`/c/${c.slug}`} target="_blank" rel="noopener noreferrer">
                    <strong>{c.name}</strong>
                  </a>
                  {c.verified && <VerifiedIcon size={13} />}
                  <span className="note small block">
                    {c.status} · {c.minted.toLocaleString()}/{c.supply.toLocaleString()} · {c.standard}
                    {c.pricing === 'curve' ? ' · curve' : ''}
                    {c.escrow ? ' · protected' : ''}
                  </span>
                  <span className="note small block">
                    by{' '}
                    <a className="mono" href={solscanAccount(c.creator)} target="_blank" rel="noopener noreferrer">
                      {short(c.creator)}
                    </a>
                    {c.x ? (
                      <>
                        {' · '}
                        <a href={c.x} target="_blank" rel="noopener noreferrer">
                          X
                        </a>
                      </>
                    ) : null}
                    {' · '}
                    {when(c.createdAt)}
                  </span>
                  {c.suspended && <span className="error small block">Suspended: {c.suspendedReason}</span>}
                </span>
              </span>
              <span className="row gap-xs wrap admin-actions">
                <button type="button" className={`btn small-btn ${c.featured ? 'primary' : 'ghost'}`} disabled={busy === `${c.id}:featured` || (!c.featured && (c.status !== 'LIVE' || c.suspended))} onClick={() => toggle(c, 'featured', !c.featured)}>
                  {c.featured ? 'Featured ✓' : 'Feature'}
                </button>
                <button type="button" className={`btn small-btn ${c.verified ? 'primary' : 'ghost'}`} disabled={busy === `${c.id}:verified`} onClick={() => toggle(c, 'verified', !c.verified)}>
                  {c.verified ? 'Verified ✓' : 'Verify'}
                </button>
                {c.suspended ? (
                  <button type="button" className="btn small-btn ghost" disabled={busy === `${c.id}:suspended`} onClick={() => toggle(c, 'suspended', false)}>
                    Unsuspend
                  </button>
                ) : (
                  <button type="button" className="btn small-btn ghost danger" onClick={() => setSuspend(c)}>
                    Suspend
                  </button>
                )}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="note">No collections match.</p>
      )}
      {data && <Pager page={data.page} pages={data.pages} onPage={setPage} limit={limit} onLimit={(n) => (setLimit(n), setPage(1))} total={data.total} />}
      {suspend && (
        <SuspendModal
          c={suspend}
          onClose={(done) => {
            setSuspend(null);
            if (done) reload();
          }}
        />
      )}
    </div>
  );
}

/** Public API: paid accounts, today's busiest keys, bans and blocks (lift them, or ban by hand). */
function ApiAdmin() {
  const api = useApi();
  const { data, error, reload } = useView('api');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [manual, setManual] = useState({ kind: 'ip', target: '', reason: '' });
  if (error) return <p className="error">{error}</p>;
  if (!data) return <Loader small label="Loading the API" />;
  const act = async (body, label) => {
    setBusy(body.target);
    setMsg('');
    try {
      await api('/api/admin', { method: 'POST', body: { action: 'api_ban', ...body } });
      setMsg(label);
      await reload();
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusy('');
    }
  };
  const until = (d) => (d ? new Date(d).toLocaleString() : '');
  return (
    <div className="stack">
      {msg && <p className="note">{msg}</p>}
      <div className="market-stats">
        <div className="pool-stat">
          <span className="note small block">Active keys</span>
          <span className="big">{data.totals.keys.toLocaleString()}</span>
        </div>
        <div className="pool-stat">
          <span className="note small block">Requests today</span>
          <span className="big">{data.totals.requestsToday.toLocaleString()}</span>
        </div>
        <div className="pool-stat">
          <span className="note small block">Refused today</span>
          <span className="big">{data.totals.limitedToday.toLocaleString()}</span>
        </div>
        <div className="pool-stat">
          <span className="note small block">Paid accounts</span>
          <span className="big">{data.accounts.length}</span>
        </div>
      </div>

      <h3 className="section-title">Banned and blocked</h3>
      {!data.keys.length && !data.ips.length ? (
        <p className="note">Nobody is banned or blocked.</p>
      ) : (
        <div className="market-table card">
          {data.keys.map((k) => (
            <div key={k.id} className="admin-row">
              <span className="log-item">
                <strong>Key {k.prefix}</strong> <span className="note small">{k.name}</span>
                <span className="note small block">
                  {short(k.wallet)} · {k.bannedAt ? `banned ${until(k.bannedAt)}` : `blocked until ${until(k.blockedUntil)}`} · strikes {k.strikes}
                  {k.reason ? ` · ${k.reason}` : ''}
                </span>
              </span>
              <button type="button" className="btn small-btn ghost" disabled={busy === k.id} onClick={() => act({ kind: 'key', target: k.id, ban: false }, `Key ${k.prefix} can be used again.`)}>
                Lift
              </button>
            </div>
          ))}
          {data.ips.map((r) => (
            <div key={r.ip} className="admin-row">
              <span className="log-item">
                <strong className="mono">{r.ip}</strong>
                <span className="note small block">
                  {r.bannedAt ? `banned ${until(r.bannedAt)}` : `blocked until ${until(r.blockedUntil)}`} · strikes {r.strikes}
                  {r.reason ? ` · ${r.reason}` : ''}
                </span>
              </span>
              <button type="button" className="btn small-btn ghost" disabled={busy === r.ip} onClick={() => act({ kind: 'ip', target: r.ip, ban: false }, `${r.ip} can use the API again.`)}>
                Lift
              </button>
            </div>
          ))}
        </div>
      )}

      <form
        className="card stack tight"
        onSubmit={(e) => {
          e.preventDefault();
          if (manual.target.trim()) act({ kind: manual.kind, target: manual.target.trim(), ban: true, reason: manual.reason }, `Banned ${manual.target.trim()}.`);
        }}
      >
        <h3 className="label">Ban by hand</h3>
        <div className="row wrap gap-s">
          <select className="input" value={manual.kind} onChange={(e) => setManual({ ...manual, kind: e.target.value })} aria-label="What to ban">
            <option value="ip">IP address</option>
            <option value="key">API key id</option>
          </select>
          <input className="input grow" value={manual.target} onChange={(e) => setManual({ ...manual, target: e.target.value })} placeholder={manual.kind === 'ip' ? '1.2.3.4' : 'Key id'} aria-label="IP or key id" />
          <input className="input grow" value={manual.reason} onChange={(e) => setManual({ ...manual, reason: e.target.value })} placeholder="Reason (optional)" aria-label="Reason" />
          <button type="submit" className="btn small-btn danger">
            Ban
          </button>
        </div>
      </form>

      <h3 className="section-title">Busiest keys today</h3>
      {!data.busiest.length ? (
        <p className="note">No API calls today.</p>
      ) : (
        <div className="market-table card">
          {data.busiest.map((k) => (
            <div key={k.id} className="admin-row">
              <span className="log-item">
                <strong>{k.prefix}</strong> <span className="note small">{k.name}</span>
                <span className="note small block">
                  {short(k.wallet)} · {k.requests.toLocaleString()} requests · {k.limited.toLocaleString()} refused · id {k.id}
                </span>
              </span>
              <button type="button" className="btn small-btn ghost" disabled={busy === k.id} onClick={() => act({ kind: 'key', target: k.id, ban: true, reason: 'Banned by an admin' }, `Key ${k.prefix} banned.`)}>
                Ban
              </button>
            </div>
          ))}
        </div>
      )}

      <h3 className="section-title">Paid plans</h3>
      {!data.accounts.length ? (
        <p className="note">No paid plans right now.</p>
      ) : (
        <div className="market-table card">
          {data.accounts.map((a) => (
            <div key={a.userId} className="admin-row">
              <span className="log-item">
                <strong>{a.plan === 'pro' ? 'Pro' : 'Builder'}</strong> <span className="note small">{short(a.wallet)}</span>
                <span className="note small block">until {until(a.until)}</span>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Launches() {
  const api = useApi();
  const { data, error, reload } = useView('launches');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  if (error) return <p className="error">{error}</p>;
  if (!data) return <Loader small label="Loading launches" />;
  if (!data.launches.length) return <p className="note">Nothing in progress. Every launch is either live, ended or still a draft.</p>;
  return (
    <div className="stack">
      {msg && <p className="note">{msg}</p>}
      <div className="market-table card">
        {data.launches.map((l) => (
          <div key={l.id} className="admin-row">
            <span className="log-item">
              <a href={`/c/${l.slug}`} target="_blank" rel="noopener noreferrer">
                <strong>{l.name}</strong>
              </a>
              <span className="note small block">
                {l.status}
                {l.progress != null ? ` · ${l.progress}%` : ''} · tries {l.attempts}
                {l.retryAt ? ` · next try ${when(l.retryAt)}` : ''} · updated {when(l.updatedAt)}
              </span>
              {l.message && <span className="note small block">{l.message}</span>}
            </span>
            {l.status !== 'INVALID' && (
              <button
                type="button"
                className="btn small-btn ghost"
                disabled={busy === l.id}
                onClick={async () => {
                  setBusy(l.id);
                  setMsg('');
                  try {
                    await api('/api/admin', { method: 'POST', body: { action: 'retry', id: l.id } });
                    setMsg(`${l.name}: retrying on the next worker tick.`);
                    await reload();
                  } catch (e) {
                    setMsg(e.message);
                  } finally {
                    setBusy('');
                  }
                }}
              >
                Retry now
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function Details({ text }) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  let pretty = text;
  try {
    pretty = JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    // keep raw
  }
  return (
    <>
      <button type="button" className="link-btn small" onClick={() => setOpen((o) => !o)}>
        {open ? 'Hide details' : 'Details'}
      </button>
      {open && <pre className="admin-pre">{pretty}</pre>}
    </>
  );
}

function Logs() {
  const [kind, setKind] = useState('');
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(30);
  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(q.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);
  const { data, error } = useView('logs', { kind, failed: failed ? 1 : '', q: query, page, limit });
  return (
    <div className="stack">
      <div className="row gap-s wrap">
        <input className="input market-search grow" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Wallet, reference id or message" aria-label="Search logs" />
        <select className="input sort-select" value={kind} onChange={(e) => (setKind(e.target.value), setPage(1))} aria-label="Kind">
          <option value="">All kinds</option>
          {(data?.kinds ?? []).map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </select>
        <label className="check-row inline">
          <input type="checkbox" checked={failed} onChange={(e) => (setFailed(e.target.checked), setPage(1))} /> Failures only
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      {!data ? (
        <Loader small label="Loading logs" />
      ) : data.rows.length ? (
        <div className="market-table card">
          {data.rows.map((r) => (
            <div key={r.id} className="admin-log">
              <span className={`log-kind ${r.ok ? 'sale' : 'cancel bad'}`}>{r.ok ? 'OK' : 'Failed'}</span>
              <span className="log-item wrap-text">
                <strong>
                  {r.kind} · {r.stage}
                </strong>{' '}
                <span className="note small">
                  {when(r.at)}
                  {r.wallet ? ` · ${short(r.wallet)}` : ''}
                  {r.ref ? ` · ${r.ref}` : ''}
                </span>
                <span className="block">{r.message}</span>
                <Details text={r.details} />
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="note">No log entries match.</p>
      )}
      {data && <Pager page={data.page} pages={data.pages} onPage={setPage} limit={limit} onLimit={(n) => (setLimit(n), setPage(1))} total={data.total} />}
    </div>
  );
}

function Settings() {
  const api = useApi();
  const { data, error, reload } = useView('settings');
  const [values, setValues] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    if (data) setValues(Object.fromEntries(Object.entries(data.values).map(([k, v]) => [k, String(v)])));
  }, [data]);
  if (error) return <p className="error">{error}</p>;
  if (!data || !values) return <Loader small label="Loading settings" />;
  return (
    <form
      className="card stack"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setMsg('');
        try {
          await api('/api/admin', { method: 'POST', body: { action: 'settings', values } });
          setMsg('Saved. New prices and fees apply within 30 seconds.');
          await reload();
        } catch (err) {
          setMsg(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="note">
        Network: <strong>{data.cluster}</strong>. Fees are split half treasury, half burned.
      </p>
      {Object.entries(data.rules).map(([k, rule]) => (
        <label key={k} className="field">
          <span className="label">{rule.label}</span>
          <input className="input" inputMode="decimal" value={values[k]} onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value.replace(/[^0-9.]/g, '') }))} />
        </label>
      ))}
      {msg && <p className="note">{msg}</p>}
      <button type="submit" className="btn primary" disabled={busy}>
        {busy ? 'Saving…' : 'Save settings'}
      </button>
    </form>
  );
}

/** Coming soon / live switch, and previewing the full site in this browser while it's coming soon. */
function SiteMode() {
  const api = useApi();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(null); // 'soon' | 'live'
  useEffect(() => {
    api('/api/admin/site')
      .then(setData)
      .catch((e) => setError(e.message));
  }, [api]);
  async function send(body) {
    setBusy(true);
    setError('');
    try {
      setData(await api('/api/admin/site', { method: 'POST', body }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }
  if (!data) return error ? <p className="error">{error}</p> : <Loader small label="Loading" />;
  return (
    <div className="stack">
      <div className="card stack">
        <div className="row between wrap gap-s">
          <h3 className="section-title">Site mode</h3>
          <span className={`status-chip ${data.soon ? 'upcoming' : 'live'}`}>{data.soon ? 'Coming soon' : 'Live'}</span>
        </div>
        <p className="note">
          {data.soon
            ? 'Visitors see the coming-soon page. Other pages send them to it and the API answers "Coming soon". Docs and this admin page stay open.'
            : 'The full site is open to everyone.'}
        </p>
        {data.forced ? (
          <p className="note warn-text">
            NEXT_PUBLIC_TOKEN_CA isn&apos;t set, so the site stays in coming-soon mode whatever you pick here. Set it in .env.local, then rebuild and restart.
          </p>
        ) : (
          <div className="row wrap gap-s">
            <button type="button" className={`btn ${data.soon ? 'ghost' : 'primary'}`} disabled={busy || !data.soon} onClick={() => setConfirm('live')}>
              Open the full site
            </button>
            <button type="button" className={`btn ${data.soon ? 'primary' : 'ghost'}`} disabled={busy || data.soon} onClick={() => setConfirm('soon')}>
              Switch to coming soon
            </button>
          </div>
        )}
        <p className="note small">Changes reach every visitor within a few seconds.</p>
      </div>

      <div className="card stack">
        <h3 className="section-title">Preview</h3>
        <p className="note">
          {data.previewing
            ? 'This browser sees the full site even while it is in coming-soon mode.'
            : 'Turn this on to use the full site in this browser while visitors see the coming-soon page.'}
        </p>
        <div className="row wrap gap-s">
          <button type="button" className="btn ghost" disabled={busy} onClick={() => send({ action: 'preview', on: !data.previewing })}>
            {data.previewing ? 'Stop previewing here' : 'Preview the full site here'}
          </button>
          <a className="btn ghost" href="/coming-soon" target="_blank" rel="noopener noreferrer">
            See the coming-soon page
          </a>
          <button type="button" className="link-btn small" disabled={busy} onClick={() => send({ action: 'end_previews' })}>
            End previews on every browser
          </button>
        </div>
      </div>
      {error && <p className="error">{error}</p>}

      {confirm && (
        <Modal title={confirm === 'live' ? 'Open the full site?' : 'Switch to coming soon?'} onClose={() => !busy && setConfirm(null)}>
          <div className="stack">
            <p className="note">
              {confirm === 'live'
                ? 'Everyone will be able to launch, mint and trade right away.'
                : 'Visitors will only see the coming-soon page. Mints, trades and the public API stop for them until you switch back. This browser keeps previewing the full site.'}
            </p>
            <div className="row">
              <button type="button" className="btn ghost grow" disabled={busy} onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button type="button" className="btn primary grow" disabled={busy} onClick={() => send({ action: 'mode', soon: confirm === 'soon' })}>
                {busy ? 'Saving…' : confirm === 'live' ? 'Go live' : 'Switch to coming soon'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function History() {
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(30);
  const { data, error } = useView('actions', { page, limit });
  if (error) return <p className="error">{error}</p>;
  if (!data) return <Loader small label="Loading" />;
  if (!data.rows.length) return <p className="note">No admin changes yet.</p>;
  return (
    <div className="stack">
      <div className="market-table card">
        {data.rows.map((r) => (
          <div key={r.id} className="admin-log">
            <span className="log-kind offer">{r.action}</span>
            <span className="log-item wrap-text">
              <span className="note small">
                {when(r.at)} · by {short(r.wallet)}
                {r.target ? ` · ${r.target}` : ''}
              </span>
              <Details text={r.details} />
            </span>
          </div>
        ))}
      </div>
      <Pager page={data.page} pages={data.pages} onPage={setPage} limit={limit} onLimit={(n) => (setLimit(n), setPage(1))} total={data.total} />
    </div>
  );
}

export default function AdminPanel() {
  const me = useMe();
  const [tab, setTab] = useState('overview');
  if (!me.ready) return <Loader page />;
  if (!me.authenticated) {
    return (
      <div className="card center signin-card">
        <p className="note">Sign in with an admin wallet.</p>
        <button type="button" className="btn primary" onClick={me.login}>
          Sign in
        </button>
      </div>
    );
  }
  if (!me.wallet) return <Loader page label="Checking your access" />;
  if (!me.isAdmin) return <p className="note">This page is for Candybook admins.</p>;
  return (
    <div className="stack">
      <div className="admin-tabs" role="tablist">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={`btn small-btn ${tab === k ? 'primary' : 'ghost'}`} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'overview' && <Overview />}
      {tab === 'site' && <SiteMode />}
      {tab === 'collections' && <Collections />}
      {tab === 'launches' && <Launches />}
      {tab === 'logs' && <Logs />}
      {tab === 'api' && <ApiAdmin />}
      {tab === 'settings' && <Settings />}
      {tab === 'history' && <History />}
    </div>
  );
}
