'use client';

import { useCallback, useEffect, useState } from 'react';
import { SignInCard } from './SignInGate';
import { Modal, short, solscanAccount, useApi, useConfirm, useMe, useUpload, usd } from './client';
import Pager from './Pager';
import Loader from './Loader';
import Img from './Img';
import VerifiedIcon from './VerifiedIcon';
import RafflesAdmin from './admin/RafflesAdmin';
import ReportsAdmin from './admin/ReportsAdmin';
import PointsAdmin from './admin/PointsAdmin';
import BackupsAdmin from './admin/BackupsAdmin';
import DiscordAdmin from './admin/DiscordAdmin';
import AiAdmin from './admin/AiAdmin';

// Admin panel: overview + server wallets, site mode (coming soon / live), environment (token address,
// links, graduation monitor and an .env checklist), collections (feature / verify / suspend), featured banners on the
// home page, launches that need a look (retry), the transaction log, admin history and fee settings. The server checks admin rights on
// every call; this page only hides itself from everyone else.

const TABS = [
  ['overview', 'Overview'],
  ['site', 'Site'],
  ['env', 'Environment'],
  ['collections', 'Collections'],
  ['featured', 'Featured'],
  ['raffles', 'Raffles'],
  ['reports', 'Reports'],
  ['points', 'Points'],
  ['discord', 'Discord bot'],
  ['ai', 'AI generator'],
  ['launches', 'Launches'],
  ['logs', 'Logs'],
  ['api', 'API'],
  ['dao', 'DAO'],
  ['backups', 'Backups'],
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
    .filter(([s]) => !['LIVE', 'ENDING', 'CLOSED', 'EXTERNAL'].includes(s))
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
/** A date for an <input type="datetime-local"> in this browser's time zone ('' for none). */
const toLocalInput = (v) => {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const fromLocalInput = (s) => (s ? new Date(s).toISOString() : null);

const FEAT_STATE = { live: ['live', 'Showing'], scheduled: ['upcoming', 'Scheduled'], ended: ['ended', 'Ended'], hidden: ['ended', 'Hidden'] };
const FEAT_BLANK = { title: '', body: '', image: '', imageDark: '', link: '', button: 'Learn more', showText: true, active: true, startsAt: '', endsAt: '' };

/** One banner image: preview, upload button and a link field. */
function FeatImageField({ label, hint, value, onChange, onPick, progress, busy, dark = false, removable = false }) {
  return (
    <div className="field">
      <span className="label">{label}</span>
      {value ? (
        <div className={`feat-admin-preview${dark ? ' dark' : ''}`}>
          <Img src={value} alt="" />
        </div>
      ) : (
        <div className={`feat-admin-preview empty note small${dark ? ' dark' : ''}`}>{dark ? 'No dark image: the main image is used' : 'No image yet'}</div>
      )}
      <div className="row wrap gap-s">
        <label className="btn ghost small-btn">
          {progress !== null ? `Uploading ${Math.round(progress * 100)}%` : value ? 'Replace image' : 'Upload image'}
          <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={onPick} disabled={busy} />
        </label>
        {removable && value && (
          <button type="button" className="link-btn small" onClick={() => onChange('')} disabled={busy}>
            Remove
          </button>
        )}
        <span className="note small">{hint} PNG, JPG, WebP or GIF up to 5 MB, or paste a link:</span>
      </div>
      <input className="input" value={value} onChange={(e) => onChange(e.target.value)} placeholder="https://…/banner.png" />
    </div>
  );
}

/**
 * Featured projects: the banner carousel above the collections on the home page. Each banner has an image
 * (3:1, 1500 × 500) and an optional dark mode image (without one, the main image shows in both themes), a
 * button with its own link, optional text over the image and optional start / end times.
 * One showing banner sits still; two or more slide.
 */
function FeaturedAdmin() {
  const api = useApi();
  const upload = useUpload();
  const [list, setList] = useState(null);
  const [form, setForm] = useState(null); // null: closed; { id?, ...fields } while adding or editing
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null); // { field, pct } while an image uploads
  const [confirm, confirmUi] = useConfirm();

  const load = useCallback(
    () =>
      api('/api/admin/featured')
        .then((d) => setList(d.banners))
        .catch((e) => setError(e.message)),
    [api]
  );
  useEffect(() => {
    load();
  }, [load]);

  async function send(body, done) {
    setBusy(true);
    setError('');
    setMsg('');
    try {
      const d = await api('/api/admin/featured', { method: 'POST', body });
      setList(d.banners);
      setMsg(done);
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function pickImage(e, field) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) return setError('The image must be 5 MB or less');
    setError('');
    setProgress({ field, pct: 0 });
    try {
      const { url } = await upload('/api/admin/featured/image', file, (pct) => setProgress({ field, pct }));
      setForm((f) => ({ ...f, [field]: url }));
    } catch (er) {
      setError(er.message);
    } finally {
      setProgress(null);
    }
  }

  async function save(e) {
    e.preventDefault();
    const { id, ...v } = form;
    const ok = await send(
      { action: 'save', id, values: { ...v, startsAt: fromLocalInput(v.startsAt), endsAt: fromLocalInput(v.endsAt) } },
      id ? 'Banner saved.' : 'Banner added.'
    );
    if (ok) setForm(null);
  }

  if (!list) return error ? <p className="error">{error}</p> : <Loader small label="Loading" />;
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const showing = list.filter((b) => b.state === 'live').length;

  return (
    <div className="stack">
      {confirmUi}
      <div className="card stack">
        <div className="row between wrap gap-s">
          <div>
            <h3 className="section-title">Featured projects</h3>
            <p className="note small">
              Banners in the carousel above the collections on the home page. {showing === 0 ? 'None showing, so the section is hidden.' : showing === 1 ? 'One showing: it stays still.' : `${showing} showing: they slide every 6 seconds.`}
            </p>
          </div>
          {!form && (
            <button type="button" className="btn primary small-btn" onClick={() => setForm({ ...FEAT_BLANK })}>
              Add a banner
            </button>
          )}
        </div>
        {msg && <p className="note">{msg}</p>}
        {error && <p className="error small">{error}</p>}

        {form && (
          <form className="stack feat-form" onSubmit={save}>
            <h4 className="section-title">{form.id ? 'Edit banner' : 'New banner'}</h4>
            <FeatImageField
              label="Image (light mode, and dark mode too if you add no dark image)"
              hint="3:1, 1500 × 500 recommended."
              value={form.image}
              onChange={(v) => setForm({ ...form, image: v })}
              onPick={(e) => pickImage(e, 'image')}
              progress={progress?.field === 'image' ? progress.pct : null}
              busy={progress !== null}
            />
            <FeatImageField
              label="Dark mode image (optional)"
              hint="Same size. Leave empty to use the image above in both themes."
              value={form.imageDark}
              onChange={(v) => setForm({ ...form, imageDark: v })}
              onPick={(e) => pickImage(e, 'imageDark')}
              progress={progress?.field === 'imageDark' ? progress.pct : null}
              busy={progress !== null}
              dark
              removable
            />
            <div className="grid2">
              <label className="field">
                <span className="label">Project name</span>
                <input className="input" maxLength={80} value={form.title} onChange={set('title')} placeholder="Candybook" required />
              </label>
              <label className="field">
                <span className="label">Button text</span>
                <input className="input" maxLength={30} value={form.button} onChange={set('button')} placeholder="Learn more" />
              </label>
            </div>
            <label className="field">
              <span className="label">Line under the name (optional)</span>
              <input className="input" maxLength={200} value={form.body} onChange={set('body')} placeholder="The sweetest NFT launchpad on Solana" />
            </label>
            <label className="field">
              <span className="label">Button link</span>
              <input className="input" value={form.link} onChange={set('link')} placeholder="https://… or /c/your-collection" required />
              <span className="note small">Links to other sites open in a new tab.</span>
            </label>
            <div className="grid2">
              <label className="field">
                <span className="label">Start showing (optional)</span>
                <input className="input" type="datetime-local" value={form.startsAt} onChange={set('startsAt')} />
              </label>
              <label className="field">
                <span className="label">Stop showing (optional)</span>
                <input className="input" type="datetime-local" value={form.endsAt} onChange={set('endsAt')} />
              </label>
            </div>
            <label className="row gap-s">
              <input type="checkbox" checked={form.showText} onChange={set('showText')} />
              <span>Show the name and line over the image</span>
            </label>
            <span className="note small feat-hint">Turn this off when the artwork already has its own text. The button always shows.</span>
            <label className="row gap-s">
              <input type="checkbox" checked={form.active} onChange={set('active')} />
              <span>Show on the home page</span>
            </label>
            <div className="row wrap gap-s">
              <button type="submit" className="btn primary small-btn" disabled={busy || progress !== null || !form.image}>
                {busy ? 'Saving…' : form.id ? 'Save' : 'Add banner'}
              </button>
              <button type="button" className="btn ghost small-btn" onClick={() => setForm(null)} disabled={busy}>
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>

      <div className="card stack">
        <h3 className="section-title">Banners ({list.length})</h3>
        {list.length === 0 && <p className="note">No banners yet.</p>}
        {list.map((b, i) => {
          const [cls, label] = FEAT_STATE[b.state] ?? ['ended', b.state];
          return (
            <div key={b.id} className="feat-admin-row">
              <div className="stack tight">
                <div className="feat-admin-thumb">
                  <Img src={b.image} alt="" loading="lazy" />
                </div>
                {b.imageDark && (
                  <div className="feat-admin-thumb dark" title="Dark mode image">
                    <Img src={b.imageDark} alt="" loading="lazy" />
                  </div>
                )}
              </div>
              <div className="stack tight feat-admin-info">
                <div className="row wrap gap-s">
                  <strong>{b.title}</strong>
                  <span className={`status-chip ${cls}`}>{label}</span>
                </div>
                <span className="note small">
                  “{b.button}” → {b.link}
                </span>
                <span className="note small">
                  {b.clicks.toLocaleString()} click{b.clicks === 1 ? '' : 's'}
                  {b.startsAt ? ` · from ${when(b.startsAt)}` : ''}
                  {b.endsAt ? ` · until ${when(b.endsAt)}` : ''}
                </span>
                <div className="row wrap gap-s">
                  <button type="button" className="link-btn small" disabled={busy || i === 0} onClick={() => send({ action: 'move', id: b.id, dir: -1 }, 'Moved up.')} aria-label={`Move ${b.title} up`}>
                    ↑ Up
                  </button>
                  <button type="button" className="link-btn small" disabled={busy || i === list.length - 1} onClick={() => send({ action: 'move', id: b.id, dir: 1 }, 'Moved down.')} aria-label={`Move ${b.title} down`}>
                    ↓ Down
                  </button>
                  <button
                    type="button"
                    className="link-btn small"
                    disabled={busy}
                    onClick={() => {
                      setForm({ id: b.id, title: b.title, body: b.body, image: b.image, imageDark: b.imageDark, link: b.link, button: b.button, showText: b.showText, active: b.active, startsAt: toLocalInput(b.startsAt), endsAt: toLocalInput(b.endsAt) });
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                  >
                    Edit
                  </button>
                  <button type="button" className="link-btn small" disabled={busy} onClick={() => send({ action: 'toggle', id: b.id, active: !b.active }, b.active ? 'Hidden.' : 'Showing again.')}>
                    {b.active ? 'Hide' : 'Show'}
                  </button>
                  <button
                    type="button"
                    className="link-btn small danger-link"
                    disabled={busy}
                    onClick={async () => {
                      const ok = await confirm({ title: 'Delete this banner?', text: `“${b.title}” will be removed from the home page. This can't be undone.`, ok: 'Delete', danger: true });
                      if (ok) send({ action: 'delete', id: b.id }, 'Deleted.');
                    }}
                  >
                    Delete
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const DAO_PHASE = {
  pending: ['upcoming', 'In review'],
  active: ['live', 'Voting'],
  passed: ['live', 'Passed'],
  failed: ['ended', 'Did not pass'],
  'no-quorum': ['ended', 'No quorum'],
  rejected: ['ended', 'Rejected'],
  cancelled: ['ended', 'Cancelled'],
  executed: ['live', 'Done'],
};

/**
 * DAO (dao.candybook.fun): which collection votes, the treasury multisig, quorum and who may propose,
 * holder perks, the Discord webhook; and the proposal queue (open for voting / reject / cancel / mark
 * a passed proposal done, with the treasury payment).
 */
function DaoAdmin() {
  const api = useApi();
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [act, setAct] = useState(null); // { id, action, note, tx }
  const load = useCallback(
    () =>
      api('/api/admin/dao')
        .then((d) => {
          setData(d);
          setForm((f) => f ?? { ...d.settings, perks: d.settings.perks.length ? d.settings.perks : [] });
        })
        .catch((e) => setError(e.message)),
    [api]
  );
  useEffect(() => {
    load();
  }, [load]);
  async function send(body, done) {
    setBusy(true);
    setError('');
    setMsg('');
    try {
      await api('/api/admin/dao', { method: 'POST', body });
      setMsg(done);
      setAct(null);
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  if (!data || !form) return error ? <p className="error">{error}</p> : <Loader small label="Loading" />;
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const setPerk = (i, k, v) => setForm({ ...form, perks: form.perks.map((p, j) => (j === i ? { ...p, [k]: v } : p)) });
  const daoUrl = (typeof window !== 'undefined' && window.__CB?.daoUrl) || '/dao';
  return (
    <div className="stack">
      <div className="card stack">
        <div className="row between wrap gap-s">
          <h3 className="section-title">DAO settings</h3>
          <a className="btn ghost small-btn" href={daoUrl} target="_blank" rel="noopener noreferrer">
            Open the DAO
          </a>
        </div>
        <label className="field">
          <span className="label">Collection that votes</span>
          <select className="input" value={form.collectionId} onChange={set('collectionId')}>
            <option value="">Not set (the DAO shows “coming soon”)</option>
            {data.collections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.slug})
              </option>
            ))}
          </select>
          <span className="note small">Holders of this collection vote. Rarer NFTs count more: top 1% ×5, top 10% ×3, top 30% ×2, the rest ×1.</span>
        </label>
        <div className="grid2">
          <label className="field">
            <span className="label">Treasury address</span>
            <input className="input mono" value={form.treasury} onChange={set('treasury')} placeholder="The multisig vault address" />
            <span className="note small">Shown with its balance on the DAO. Use a multisig (e.g. Squads) so no single key can move it.</span>
          </label>
          <label className="field">
            <span className="label">Treasury link (optional)</span>
            <input className="input" value={form.treasuryUrl} onChange={set('treasuryUrl')} placeholder="https://app.squads.so/…" />
            <span className="note small">Where holders can see the multisig itself.</span>
          </label>
          <label className="field">
            <span className="label">Quorum (% of all voting power)</span>
            <input className="input" type="number" min="1" max="100" value={form.quorumPct} onChange={set('quorumPct')} />
            <span className="note small">A vote only counts if at least this much of the power votes (Abstain included).</span>
          </label>
          <label className="field">
            <span className="label">NFTs needed to propose</span>
            <input className="input" type="number" min="1" max="1000" value={form.proposeMin} onChange={set('proposeMin')} />
          </label>
        </div>
        <label className="row gap-s">
          <input type="checkbox" checked={form.review} onChange={set('review')} />
          <span>Review proposals before they go to a vote (recommended: blocks spam)</span>
        </label>
        <label className="field">
          <span className="label">Discord webhook (optional)</span>
          <input className="input mono" value={form.discord} onChange={set('discord')} placeholder="https://discord.com/api/webhooks/…" />
          <span className="note small">Posts when a vote opens and when it closes, with the result.</span>
        </label>
        <div className="stack tight">
          <span className="label">Holder perks</span>
          <span className="note small">Links only holders see on the DAO (a private Discord invite, early access, an allowlist form…).</span>
          {form.perks.map((p, i) => (
            <div key={i} className="row wrap gap-s">
              <input className="input" style={{ flex: '1 1 160px' }} value={p.title} onChange={(e) => setPerk(i, 'title', e.target.value)} placeholder="Title" maxLength={60} />
              <input className="input" style={{ flex: '2 1 220px' }} value={p.url} onChange={(e) => setPerk(i, 'url', e.target.value)} placeholder="https://" />
              <input className="input" style={{ flex: '2 1 220px' }} value={p.note} onChange={(e) => setPerk(i, 'note', e.target.value)} placeholder="Short note (optional)" maxLength={160} />
              <button type="button" className="link-btn small" onClick={() => setForm({ ...form, perks: form.perks.filter((_, j) => j !== i) })}>
                Remove
              </button>
            </div>
          ))}
          {form.perks.length < 12 && (
            <button type="button" className="btn ghost small-btn fit" onClick={() => setForm({ ...form, perks: [...form.perks, { title: '', url: '', note: '' }] })}>
              Add a perk
            </button>
          )}
        </div>
        <div className="row wrap gap-s">
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={() =>
              send(
                {
                  action: 'settings',
                  values: {
                    collectionId: form.collectionId,
                    treasury: form.treasury,
                    treasuryUrl: form.treasuryUrl,
                    quorumPct: form.quorumPct,
                    proposeMin: form.proposeMin,
                    review: form.review,
                    discord: form.discord,
                    perks: form.perks,
                  },
                },
                'Saved.'
              )
            }
          >
            Save DAO settings
          </button>
        </div>
      </div>

      <div className="card stack">
        <h3 className="section-title">Proposals</h3>
        {!data.proposals.length && <p className="note">No proposals yet.</p>}
        {data.proposals.map((p) => {
          const [cls, label] = DAO_PHASE[p.phase] ?? ['ended', p.phase];
          return (
            <div key={p.id} className="dao-admin-row stack tight">
              <div className="row between wrap gap-s">
                <a href={`${daoUrl}/p/${p.id}`} target="_blank" rel="noopener noreferrer">
                  <strong>
                    #{p.id} {p.title}
                  </strong>
                </a>
                <span className={`status-chip ${cls}`}>{label}</span>
              </div>
              <span className="note small">
                by {short(p.author)} · {p.durationHours / 24} day vote{p.ask ? ` · asks ${p.ask.amount} ${p.ask.token === 'SOL' ? 'SOL' : '$' + (window.__CB?.symbol || 'CANDYBOOK')} to ${short(p.ask.to)}` : ''}
                {p.phase !== 'pending' && ` · ${p.tally.voters} voters · ${p.tally.voted}/${p.tally.total} power`}
              </span>
              {p.excerpt && <span className="note small">{p.excerpt}</span>}
              <div className="row wrap gap-s">
                {p.phase === 'pending' && (
                  <>
                    <button type="button" className="btn primary small-btn" disabled={busy} onClick={() => send({ action: 'open', id: p.id }, `#${p.id} is open for voting.`)}>
                      Open for voting
                    </button>
                    <button type="button" className="btn ghost small-btn" disabled={busy} onClick={() => setAct({ id: p.id, action: 'reject', note: '' })}>
                      Reject
                    </button>
                  </>
                )}
                {['pending', 'active'].includes(p.phase) && (
                  <button type="button" className="link-btn small" disabled={busy} onClick={() => setAct({ id: p.id, action: 'cancel', note: '' })}>
                    Cancel
                  </button>
                )}
                {p.phase === 'passed' && (
                  <button type="button" className="btn ghost small-btn" disabled={busy} onClick={() => setAct({ id: p.id, action: 'executed', tx: '' })}>
                    Mark done
                  </button>
                )}
                {p.executedTx && (
                  <a className="note small" href={`https://solscan.io/tx/${p.executedTx}`} target="_blank" rel="noopener noreferrer">
                    Payment ↗
                  </a>
                )}
              </div>
              {act?.id === p.id && (
                <div className="row wrap gap-s">
                  {act.action === 'executed' ? (
                    <input className="input mono" style={{ flex: '1 1 320px' }} value={act.tx} onChange={(e) => setAct({ ...act, tx: e.target.value })} placeholder="Treasury payment transaction (optional)" />
                  ) : (
                    <input className="input" style={{ flex: '1 1 320px' }} value={act.note} onChange={(e) => setAct({ ...act, note: e.target.value })} placeholder="Reason (shown to the author)" maxLength={300} />
                  )}
                  <button type="button" className="btn primary small-btn" disabled={busy} onClick={() => send({ action: act.action, id: p.id, note: act.note, tx: act.tx }, 'Done.')}>
                    {act.action === 'executed' ? 'Mark done' : act.action === 'reject' ? 'Reject' : 'Cancel the proposal'}
                  </button>
                  <button type="button" className="link-btn small" onClick={() => setAct(null)}>
                    Never mind
                  </button>
                </div>
              )}
            </div>
          );
        })}
        <p className="note small">Comments can be hidden from the proposal page itself (signed in as an admin).</p>
      </div>
      {msg && <p className="note">{msg}</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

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
            No token address is set, so the site stays in coming-soon mode whatever you pick here. Set it in the Environment tab.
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


// ── Environment: what's set in .env.local, the token address, links and the graduation monitor ──

const STATUS_LABEL = { ok: 'Set', warn: 'Check', missing: 'Missing', off: 'Off' };
const ROUTE_LABEL = {
  curve: 'pump.fun bonding curve',
  amm: 'PumpSwap pool',
  jupiter: 'Jupiter (graduated)',
  migrating: 'Curve complete, no market answering yet',
  unknown: 'Not checked yet',
};
const compactUsd = (n) => (n == null ? '—' : `$${Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(n)}`);

/** Polls /api/health until a new server process answers (and, if given, with the new token address). */
function waitForRestart(startedAt, mint) {
  return new Promise((resolve) => {
    const since = Date.now();
    const tick = async () => {
      try {
        const j = await (await fetch('/api/health', { cache: 'no-store' })).json();
        if (j.startedAt && j.startedAt !== startedAt && (!mint || j.mint === mint)) return resolve(true);
      } catch {
        // down while restarting: expected
      }
      if (Date.now() - since > 120_000) return resolve(false);
      setTimeout(tick, 2000);
    };
    setTimeout(tick, 2500);
  });
}

function EnvRow({ r }) {
  return (
    <div className="env-row">
      <span className={`env-dot ${r.status}`} aria-hidden="true" />
      <span className="env-main">
        <span className="env-label">{r.label}</span>
        <span className="env-value" title={r.value}>
          {r.value}
        </span>
        {r.hint && <span className="note small block">{r.hint}</span>}
      </span>
      <span className={`env-chip ${r.status}`}>{STATUS_LABEL[r.status]}</span>
    </div>
  );
}

function RestartNote({ phase }) {
  if (!phase) return null;
  return (
    <p className={`note env-phase ${phase.kind}`} role="status">
      {phase.kind === 'restarting' && <Loader small label="" />} {phase.text}
      {phase.kind === 'done' && (
        <>
          {' '}
          <button type="button" className="link-btn" onClick={() => window.location.reload()}>
            Reload
          </button>
        </>
      )}
    </p>
  );
}

function TokenCard({ data, onDone }) {
  const api = useApi();
  const [address, setAddress] = useState('');
  const [ticker, setTicker] = useState(data.current.symbol || 'CANDYBOOK');
  const [check, setCheck] = useState(null);
  const [checking, setChecking] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [phase, setPhase] = useState(null);
  const busy = phase?.kind === 'saving' || phase?.kind === 'restarting';
  const valid = check?.ok && check.mint === address.trim();
  async function runCheck() {
    setChecking(true);
    try {
      setCheck(await api('/api/admin/env', { method: 'POST', body: { action: 'check_mint', address } }));
    } catch (e) {
      setCheck({ ok: false, error: e.message });
    } finally {
      setChecking(false);
    }
  }
  async function save() {
    setPhase({ kind: 'saving', text: 'Saving…' });
    try {
      const r = await api('/api/admin/env', { method: 'POST', body: { action: 'save_token', address, symbol: ticker } });
      setConfirm(false);
      if (!r.restarting) return setPhase({ kind: 'warn', text: r.message });
      setPhase({ kind: 'restarting', text: "Restarting the site… this updates when it's back." });
      const back = await waitForRestart(data.startedAt, r.mint);
      setPhase(back ? { kind: 'done', text: 'Done. The site now uses the new token.' } : { kind: 'warn', text: "The site hasn't come back with the new address yet. Check: pm2 logs candybook" });
      if (back) onDone();
    } catch (e) {
      setConfirm(false);
      setPhase({ kind: 'error', text: e.message });
    }
  }
  return (
    <div className="card stack">
      <h3 className="section-title">Token contract address</h3>
      <div className="env-current">
        <span className="note small block">In use now</span>
        <span className="mono wrap-text">{data.current.tokenCa || 'not set'}</span>
      </div>
      <label className="field">
        <span className="label">New contract address</span>
        <span className="row gap-s">
          <input
            className="input mono grow"
            placeholder="Token mint address"
            value={address}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => {
              setAddress(e.target.value);
              setCheck(null);
            }}
          />
          <button type="button" className="btn ghost" disabled={!address.trim() || checking || busy} onClick={runCheck}>
            {checking ? 'Checking…' : 'Check'}
          </button>
        </span>
      </label>
      {check && <p className={check.ok ? 'note env-ok' : 'error'}>{check.ok ? `Token mint found · ${check.program} · ${check.decimals} decimals` : check.error}</p>}
      <label className="field">
        <span className="label">Ticker shown on the site</span>
        <input className="input env-ticker" maxLength={16} value={ticker} onChange={(e) => setTicker(e.target.value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase())} />
      </label>
      <button type="button" className="btn primary" disabled={!valid || !ticker || busy} onClick={() => setConfirm(true)}>
        Save &amp; restart site
      </button>
      <p className="note small">Writes TOKEN_CA and TOKEN_SYMBOL to .env.local (a backup copy is kept) and restarts the app with pm2. No rebuild needed. The site is offline for a few seconds.</p>
      <RestartNote phase={phase} />
      {confirm && (
        <Modal title="Switch the token?" onClose={() => !busy && setConfirm(false)}>
          <div className="stack">
            <p className="note">New payments, prices and the home page will use:</p>
            <p className="mono wrap-text env-current">{address.trim()}</p>
            <p className="note">Payments already made aren&apos;t affected. The site restarts (a few seconds offline).</p>
            <div className="row">
              <button type="button" className="btn ghost grow" disabled={busy} onClick={() => setConfirm(false)}>
                Cancel
              </button>
              <button type="button" className="btn primary grow" disabled={busy} onClick={save}>
                {busy ? 'Saving…' : 'Switch & restart'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function MarketCard({ data, setData }) {
  const api = useApi();
  const m = data.market;
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [diag, setDiag] = useState(null);
  async function send(body, key) {
    setBusy(key);
    setError('');
    try {
      const r = await api('/api/admin/env', { method: 'POST', body });
      if (r.diag) setDiag(r.diag);
      setData(r);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }
  if (!data.current.tokenCa) {
    return (
      <div className="card stack">
        <h3 className="section-title">Market and graduation</h3>
        <p className="note">Set the token address first.</p>
      </div>
    );
  }
  if (m?.error) return <p className="error">{m.error}</p>;
  const mon = m.monitor;
  const monitorText = !mon.enabled
    ? data.cluster !== 'mainnet'
      ? 'off on devnet (no real market)'
      : 'off'
    : mon.paused
      ? `stopped${mon.pausedAt ? ` since ${when(mon.pausedAt)}` : ''}`
      : m.graduated
        ? 'finished: the token graduated'
        : mon.lastError
          ? `error: ${mon.lastError}`
          : mon.running
            ? `checking every ${mon.nextCheckSec ?? '…'}s`
            : 'starting';
  return (
    <div className="card stack">
      <h3 className="section-title">Market and graduation</h3>
      <div className="env-list">
        <EnvRow r={{ label: 'Buy / sell route', status: ['curve', 'amm', 'jupiter'].includes(m.route) ? 'ok' : 'warn', value: `${ROUTE_LABEL[m.route] ?? m.route}${m.override !== 'auto' ? ' · set by hand' : ''}${m.route === 'amm' && m.pool ? ` · ${short(m.pool.address)}` : ''}` }} />
        <EnvRow r={{ label: 'Graduated', status: m.graduated ? 'ok' : 'off', value: m.graduated ? `yes${m.graduatedAt ? ` · ${when(m.graduatedAt)}` : ''}` : 'not yet (still on pump.fun)' }} />
        <EnvRow r={{ label: 'Price · market cap', status: m.priceUsd ? 'ok' : 'off', value: m.priceUsd ? `$${Number(m.priceUsd).toPrecision(4)} · ${compactUsd(m.mcapUsd)} · ${when(m.fetchedAt)}${m.marketSource ? ` · ${m.marketSource}` : ''}` : 'no reading yet' }} />
      </div>

      <div className="env-monitor">
        <span className="env-main">
          <span className="env-label">Graduation monitor</span>
          <span className="note small block">{monitorText}</span>
          <span className="note small block">
            Reads the market cap from the bonding curve on-chain every 2 min, every 30s from {compactUsd(mon.watchMcapUsd)} and every 5s from {compactUsd(mon.closeMcapUsd)}, then confirms graduation on-chain. Stops by itself once the token graduates.
          </span>
          <span className="note small block">
            Solana Tracker is only a backup for when the chain can&apos;t be read: {m.trackerCalls ?? 0} of {m.trackerBudget} calls used this month.
          </span>
        </span>
        <button
          type="button"
          className={`btn small-btn ${mon.paused ? 'primary' : 'ghost'}`}
          disabled={!mon.enabled || !!busy || m.graduated}
          onClick={() => send({ action: 'monitor', on: mon.paused }, 'monitor')}
        >
          {busy === 'monitor' ? '…' : mon.paused ? '▶ Start' : '■ Stop'}
        </button>
      </div>

      <div className="stack tight">
        <span className="label">Where buys and sells go</span>
        <div className="row wrap gap-s" role="radiogroup" aria-label="Trade route">
          {[
            ['auto', 'Auto (detect)'],
            ['curve', 'pump.fun'],
            ['amm', 'PumpSwap'],
          ].map(([v, label]) => (
            <button key={v} type="button" role="radio" aria-checked={m.override === v} className={`preset tab ${m.override === v ? 'on' : ''}`} disabled={!!busy} onClick={() => m.override !== v && send({ action: 'route', value: v }, 'route')}>
              {label}
            </button>
          ))}
        </div>
        <span className="note small">Auto follows graduation by itself. Pick pump.fun or PumpSwap only to force it; the choice is checked on-chain first.</span>
      </div>

      <button type="button" className="btn ghost" disabled={!!busy} onClick={() => send({ action: 'recheck' }, 'recheck')}>
        {busy === 'recheck' ? 'Checking…' : 'Re-check market now'}
      </button>
      {diag && (
        <div className="env-diag mono">
          <strong>Route: {diag.route}</strong>
          {diag.lines.map((l) => (
            <span key={l} className="block wrap-text">
              {l}
            </span>
          ))}
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

function PriceSourcesCard({ data, setData }) {
  const api = useApi();
  const ps = data.priceSources;
  const [order, setOrder] = useState(ps?.order ?? []);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [test, setTest] = useState(null);
  if (!ps) return null;
  const off = Object.keys(ps.all).filter((id) => !order.includes(id));
  const changed = JSON.stringify(order) !== JSON.stringify(ps.order);
  const move = (i, d) =>
    setOrder((o) => {
      const n = [...o];
      if (i + d < 0 || i + d >= n.length) return o;
      [n[i], n[i + d]] = [n[i + d], n[i]];
      return n;
    });
  async function run(body, key) {
    setBusy(key);
    setError('');
    try {
      const r = await api('/api/admin/env', { method: 'POST', body });
      if (r.test) setTest(r.test);
      else {
        setData(r);
        setOrder(r.priceSources.order);
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }
  const fmt = (usd) => (usd >= 1 ? `$${usd.toFixed(2)}` : `$${Number(usd).toPrecision(4)}`);
  return (
    <div className="card stack">
      <h3 className="section-title">Price sources</h3>
      <p className="note small">
        Where the ${data.current.symbol} price comes from, tried top to bottom until one answers. All free: Solana Tracker is never used for prices. A price is only looked up when someone pays (at most 15s old) or a page needs one (at most 2 min old). If
        every source fails for a moment, the last good price keeps payments going (up to 5 min).
      </p>
      <div className="stack tight">
        {order.map((id, i) => (
          <div key={id} className="row gap-s" style={{ alignItems: 'center' }}>
            <span className="env-label grow">
              {i + 1}. {ps.all[id]}
            </span>
            <button type="button" className="btn ghost small-btn" disabled={i === 0 || !!busy} onClick={() => move(i, -1)} aria-label={`Move ${ps.all[id]} up`}>
              ↑
            </button>
            <button type="button" className="btn ghost small-btn" disabled={i === order.length - 1 || !!busy} onClick={() => move(i, 1)} aria-label={`Move ${ps.all[id]} down`}>
              ↓
            </button>
            <button type="button" className="btn ghost small-btn" disabled={order.length === 1 || !!busy} onClick={() => setOrder((o) => o.filter((x) => x !== id))}>
              Off
            </button>
          </div>
        ))}
        {off.map((id) => (
          <div key={id} className="row gap-s" style={{ alignItems: 'center', opacity: 0.6 }}>
            <span className="env-label grow">{ps.all[id]} · off</span>
            <button type="button" className="btn ghost small-btn" disabled={!!busy} onClick={() => setOrder((o) => [...o, id])}>
              On
            </button>
          </div>
        ))}
      </div>
      <div className="row wrap gap-s">
        <button type="button" className="btn primary" disabled={!changed || !!busy} onClick={() => run({ action: 'price_sources', order }, 'save')}>
          {busy === 'save' ? 'Saving…' : 'Save order'}
        </button>
        <button type="button" className="btn ghost" disabled={!!busy} onClick={() => run({ action: 'test_prices' }, 'test')}>
          {busy === 'test' ? 'Asking every source…' : 'Test price sources'}
        </button>
      </div>
      {test && (
        <div className="env-diag mono">
          <strong>SOL</strong>
          {test.sol.map((r) => (
            <span key={`s-${r.id}`} className="block wrap-text">
              {r.ok ? '✓' : '✗'} {r.id}: {r.ok ? fmt(r.usd) : r.error} · {r.ms}ms
            </span>
          ))}
          <strong>${data.current.symbol}</strong>
          {test.token.map((r) => (
            <span key={`t-${r.id}`} className="block wrap-text">
              {r.ok ? '✓' : '✗'} {r.label}: {r.ok ? fmt(r.usd) : r.error} · {r.ms}ms
            </span>
          ))}
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

function LinksCard({ data, onDone }) {
  const api = useApi();
  const [v, setV] = useState({ xUrl: data.current.xUrl || '', discordUrl: data.current.discordUrl || '', telegramUrl: data.current.telegramUrl || '' });
  const [phase, setPhase] = useState(null);
  const busy = phase?.kind === 'saving' || phase?.kind === 'restarting';
  const changed = v.xUrl !== (data.current.xUrl || '') || v.discordUrl !== (data.current.discordUrl || '') || v.telegramUrl !== (data.current.telegramUrl || '');
  async function save(e) {
    e.preventDefault();
    setPhase({ kind: 'saving', text: 'Saving…' });
    try {
      const r = await api('/api/admin/env', { method: 'POST', body: { action: 'save_links', ...v } });
      if (!r.restarting) return setPhase({ kind: 'warn', text: r.message });
      setPhase({ kind: 'restarting', text: 'Restarting the site…' });
      const back = await waitForRestart(data.startedAt);
      setPhase(back ? { kind: 'done', text: 'Done. The new links are live.' } : { kind: 'warn', text: "The site hasn't come back yet. Check: pm2 logs candybook" });
      if (back) onDone();
    } catch (err) {
      setPhase({ kind: 'error', text: err.message });
    }
  }
  return (
    <form className="card stack" onSubmit={save}>
      <h3 className="section-title">Social links</h3>
      {[
        ['xUrl', 'X', 'https://x.com/…'],
        ['discordUrl', 'Discord (also the support contact in the Terms)', 'https://discord.gg/…'],
        ['telegramUrl', 'Telegram', 'https://t.me/…'],
      ].map(([k, label, ph]) => (
        <label key={k} className="field">
          <span className="label">{label}</span>
          <input className="input" type="url" placeholder={ph} value={v[k]} onChange={(e) => setV((s) => ({ ...s, [k]: e.target.value }))} />
        </label>
      ))}
      <button type="submit" className="btn primary" disabled={!changed || busy}>
        Save &amp; restart site
      </button>
      <p className="note small">Shown in the footer, the Terms and the coming-soon page. Empty hides the icon. Saved to .env.local (X_URL, DISCORD_URL, TELEGRAM_URL).</p>
      <RestartNote phase={phase} />
    </form>
  );
}

function Environment() {
  const api = useApi();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    setError('');
    return api('/api/admin/env')
      .then(setData)
      .catch((e) => setError(e.message));
  }, [api]);
  useEffect(() => {
    load();
  }, [load]);
  if (error) return <p className="error">{error}</p>;
  if (!data) return <Loader small label="Checking the environment" />;
  const all = data.groups.flatMap((g) => g.rows);
  const missing = all.filter((r) => r.status === 'missing').length;
  const warn = all.filter((r) => r.status === 'warn').length;
  return (
    <div className="stack">
      <p className={`note env-summary ${missing ? 'bad' : warn ? 'warn' : 'good'}`}>
        {missing ? `${missing} setting${missing === 1 ? '' : 's'} missing` : warn ? `${warn} to check` : 'Everything is set'} · {data.cluster} · {data.pm2 ? 'running under pm2' : 'not under pm2 (restart by hand after saving)'}
      </p>
      <div className="env-grid">
        <div className="stack">
          <TokenCard data={data} onDone={load} />
          <MarketCard data={data} setData={setData} />
          <PriceSourcesCard key={(data.priceSources?.order ?? []).join()} data={data} setData={setData} />
          <LinksCard data={data} onDone={load} />
        </div>
        <div className="stack">
          {data.groups.map((g) => (
            <div key={g.title} className="card stack tight">
              <h3 className="section-title">{g.title}</h3>
              <div className="env-list">
                {g.rows.map((r) => (
                  <EnvRow key={r.label} r={r} />
                ))}
              </div>
            </div>
          ))}
          <p className="note small">Secrets are never shown here, only whether they&apos;re set. Edit everything else in .env.local on the server, then restart (NEXT_PUBLIC_ values also need a rebuild).</p>
        </div>
      </div>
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
      <SignInCard title="Sign in to Admin" text="Use an admin wallet." />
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
      {tab === 'env' && <Environment />}
      {tab === 'collections' && <Collections />}
      {tab === 'featured' && <FeaturedAdmin />}
      {tab === 'raffles' && <RafflesAdmin />}
      {tab === 'reports' && <ReportsAdmin />}
      {tab === 'points' && <PointsAdmin />}
      {tab === 'discord' && <DiscordAdmin />}
      {tab === 'ai' && <AiAdmin />}
      {tab === 'launches' && <Launches />}
      {tab === 'logs' && <Logs />}
      {tab === 'api' && <ApiAdmin />}
      {tab === 'dao' && <DaoAdmin />}
      {tab === 'backups' && <BackupsAdmin />}
      {tab === 'settings' && <Settings />}
      {tab === 'history' && <History />}
    </div>
  );
}
