'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Pager, { usePagedList } from './Pager';
import BrandIcon from './BrandIcon';
import ShieldIcon from './ShieldIcon';
import VerifiedIcon from './VerifiedIcon';
import { ActiveFilters, BatchModal, BulkListModal, CollectionMarket, FilterButton, HolderListings, MarketModal, MiniSearch, SweepModal, jobs } from './Market';
import { brandIcon } from '../lib/brand-icons.mjs';
import { Modal, TxSteps, short, solscanAccount, solscanTx, symbol, useApi, useMe, useTxFlow, usd } from './client';
import Loader from './Loader';
import Img from './Img';
import { LoadError } from './ErrorScreen';
import WatchStar from './WatchStar';
import { AlertButton, RemindButton, ReportButton } from './Growth';
import { CollectionUpdates } from './CreatorTools';

// Public collection page: details, mint phases (with your eligibility), referral link, your NFTs, marketplace, analytics.

const GATE_TEXT = {
  public: 'Everyone',
  allowlist: 'Allowlist',
  nft: 'NFT holders',
  token: `$${symbol} holders`,
};

function Countdown({ to }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const ms = Math.max(0, new Date(to).getTime() - now);
  const d = Math.floor(ms / 86_400_000);
  const h = Math.floor((ms % 86_400_000) / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return (
    <span className="mono">
      {d > 0 ? `${d}d ` : ''}
      {h}h {m}m {s}s
    </span>
  );
}

/** Trait filter { type: [values] } as repeated &trait=Type:Value query params. */
const traitQuery = (traits) =>
  Object.entries(traits)
    .flatMap(([t, vs]) => vs.map((v) => `&trait=${encodeURIComponent(`${t}:${v}`)}`))
    .join('');

function useRef_(slug) {
  const [ref, setRef] = useState('');
  useEffect(() => {
    const key = `cb-ref:${slug}`;
    const fromUrl = new URLSearchParams(window.location.search).get('ref');
    try {
      if (fromUrl) localStorage.setItem(key, fromUrl);
      setRef(fromUrl || localStorage.getItem(key) || '');
    } catch {
      setRef(fromUrl || '');
    }
  }, [slug]);
  return ref;
}

function MintPanel({ c, pool, onMinted, picked, onUnpick }) {
  const me = useMe();
  const api = useApi();
  const ref = useRef_(c.slug);
  const [elig, setElig] = useState({});
  const [active, setActive] = useState(null);
  const [qty, setQty] = useState(1);
  const [over, setOver] = useState(false); // asked for more than can be minted: the box shows the most
  const [job, setJob] = useState(null);
  const flow = useTxFlow(me.wallet, { prepareUrl: '/api/mint/prepare', submitUrl: '/api/mint/submit' });
  const soldOut = c.minted >= c.supply;
  const ended = c.phase === 'ended';

  const loadElig = useCallback(() => {
    if (!me.authenticated || !me.wallet || c.status !== 'LIVE') return;
    api(`/api/mint/eligibility?collectionId=${c.id}`)
      .then((d) => setElig(Object.fromEntries(d.phases.map((p) => [p.idx, p]))))
      .catch(() => undefined);
  }, [api, c.id, c.status, me.authenticated, me.wallet]);
  useEffect(loadElig, [loadElig]);

  const visible = c.phases.filter((p) => p.state !== 'ended');
  const shown = visible.length ? visible : c.phases;
  const pickMode = c.mintMode === 'pick';
  // Several at once: random mints (or a random pick where buyers pick), as many as are left (and your
  // wallet limit allows). Big runs are prepared and approved in groups of 25.
  const canMany = !(pickMode && picked);
  const maxFor = (e) => Math.max(1, Math.min(c.supply - c.minted, e?.limit ? Math.max(1, e.limit - e.minted) : Infinity));
  const stepUsd = pool ? (pool.startUsd * pool.stepPct) / 100 : 0;
  const estimate = (p, n) => (pool ? n * pool.buyUsd + stepUsd * ((n * (n - 1)) / 2) : n * (p.priceUsd || 0));

  return (
    <div className="card stack mint-panel">
      <div className="row between">
        <div>
          <p className="label">Minted</p>
          <p className="big-num">
            {c.minted.toLocaleString()} <span className="of">/ {c.supply.toLocaleString()}</span>
          </p>
        </div>
        {c.hidden && <span className="pill-s">Hidden until reveal</span>}
      </div>
      <div className="bar wide">
        <span style={{ width: `${c.supply ? Math.min(100, (c.minted / c.supply) * 100) : 0}%` }} />
      </div>
      {pool && !ended && !soldOut && (
        <div className="price-now">
          <span className="note">Price now</span>
          <strong>{usd(pool.buyUsd)}</strong>
        </div>
      )}
      {(ended || soldOut) && <p className="phase-line">{soldOut ? 'Sold out 🍬' : 'Mint ended'}</p>}

      {!ended && !soldOut && pickMode && (
        <div className="picked">
          {picked ? (
            <>
              {picked.image && <Img src={picked.image} alt="" />}
              <span className="grow">
                <span className="label block">Your pick</span>
                <strong>{picked.name}</strong>
              </span>
              <button type="button" className="link-btn" onClick={onUnpick} disabled={flow.stage !== 'idle'}>
                Clear
              </button>
            </>
          ) : (
            <span className="note small">Pick an NFT from the list, or mint a random one.</span>
          )}
        </div>
      )}

      {!ended && !soldOut && (
        <div className="stack">
          {shown.map((p) => {
            const e = elig[p.idx];
            const isActive = active === p.idx && flow.stage !== 'idle';
            return (
              <div key={p.idx} className={`phase-box ${p.state}`}>
                <div className="row between">
                  <strong>{p.name}</strong>
                  <span className={`status-chip ${p.state === 'live' ? 'live' : p.state === 'upcoming' ? 'upcoming' : ''}`}>{p.state === 'live' ? 'Live' : p.state === 'upcoming' ? 'Soon' : 'Ended'}</span>
                </div>
                <p className="note small">
                  {pool ? 'Curve price' : p.priceUsd ? usd(p.priceUsd) : 'Free'} · {GATE_TEXT[p.gate]}
                  {p.gate === 'token' ? ` ($${p.gateMinUsd}+)` : ''}
                  {p.walletLimit ? ` · ${p.walletLimit} per wallet` : ''}
                  {p.supplyCap ? ` · ${p.supplyCap} max` : ''}
                </p>
                <p className="note small">
                  {p.state === 'upcoming' ? (
                    <>
                      Starts in <Countdown to={p.startAt} />
                    </>
                  ) : p.state === 'live' ? (
                    p.endAt ? (
                      <>
                        Ends in <Countdown to={p.endAt} />
                      </>
                    ) : (
                      'Open until sold out'
                    )
                  ) : null}
                </p>
                {p.state === 'live' &&
                  (!me.authenticated ? (
                    <button type="button" className="btn primary" onClick={me.login}>
                      Sign in to mint
                    </button>
                  ) : isActive ? (
                    <TxSteps
                      flow={flow}
                      actionLabel="Mint"
                      doneText="Minted! It's in your wallet."
                      onDone={() => {
                        flow.reset();
                        setActive(null);
                        onMinted();
                        loadElig();
                      }}
                    />
                  ) : e && !e.ok ? (
                    <p className="note small warn-text">{e.reason}</p>
                  ) : (
                    <>
                      {canMany && maxFor(e) > 1 && (
                        <div className="qty-row">
                          <span className="label">How many</span>
                          <div className="qty-stepper" role="group" aria-label="How many to mint">
                            <button type="button" onClick={() => (setOver(false), setQty((q) => Math.max(1, Math.min(q, maxFor(e)) - 1)))} disabled={Math.min(qty, maxFor(e)) <= 1} aria-label="One less">
                              −
                            </button>
                            <input
                              className="qty-input"
                              inputMode="numeric"
                              value={Math.min(qty, maxFor(e))}
                              onChange={(ev) => {
                                const n = Number(ev.target.value.replace(/[^0-9]/g, '').slice(0, 7)) || 1;
                                setOver(n > maxFor(e));
                                setQty(Math.max(1, Math.min(maxFor(e), n)));
                              }}
                              onFocus={(ev) => ev.target.select()}
                              aria-label="How many to mint"
                            />
                            <button type="button" onClick={() => (setOver(false), setQty((q) => Math.min(maxFor(e), q + 1)))} disabled={qty >= maxFor(e)} aria-label="One more">
                              +
                            </button>
                          </div>
                          {over && qty >= maxFor(e) && <span className="note small">That&apos;s the most you can mint right now.</span>}
                          {(pool || p.priceUsd > 0) && Math.min(qty, maxFor(e)) > 1 && <span className="note small">≈ {usd(estimate(p, Math.min(qty, maxFor(e))))} + fee</span>}
                        </div>
                      )}
                      <button
                        type="button"
                        className="btn primary"
                        disabled={flow.busy || !me.wallet || (active !== null && active !== p.idx && flow.stage !== 'idle')}
                        onClick={() => {
                          const n = canMany ? Math.min(qty, maxFor(e)) : 1;
                          if (n > 1) {
                            setJob(jobs.mintMany(c, { phase: p.idx, count: n, ref }));
                            return;
                          }
                          setActive(p.idx);
                          flow.prepare({ collectionId: c.id, phase: p.idx, ref: ref || undefined, item: pickMode && picked ? picked.idx : undefined });
                        }}
                      >
                        {flow.busy && active === p.idx
                          ? 'Preparing…'
                          : pickMode && picked
                            ? `Mint ${picked.name}`
                            : canMany && Math.min(qty, maxFor(e)) > 1
                              ? `Mint ${Math.min(qty, maxFor(e))}${pickMode ? ' random' : ''}`
                              : pickMode
                                ? 'Mint a random one'
                                : 'Mint'}
                      </button>
                      {e?.limit ? <p className="note small">You&apos;ve minted {e.minted} of {e.limit} here</p> : null}
                      {active === p.idx && flow.stage === 'idle' && flow.error && <p className="error">{flow.error}</p>}
                    </>
                  ))}
                {isActive && flow.stage === 'done' && flow.result?.asset && (
                  <a className="link" href={`/nft/${flow.result.asset}`}>
                    See your NFT
                  </a>
                )}
              </div>
            );
          })}
          <p className="note small">
            {!pickMode && 'You get a random NFT from the ones not minted yet. '}
            Paid in ${symbol} at the live price, plus a 2.5% fee (1.5% if you hold $100+ of ${symbol}).
            {c.maxPerWallet ? ` Limit ${c.maxPerWallet} per wallet across all phases.` : ''}
            {pool ? ' Minting several at once: each one costs a step more than the last.' : ''}
          </p>
        </div>
      )}
      {job && (
        <BatchModal
          job={job}
          onClose={(changed) => {
            setJob(null);
            if (changed) {
              setQty(1);
              onMinted();
              loadElig();
            }
          }}
        />
      )}
    </div>
  );
}

/**
 * The whole collection (any mint mode, random ones too): every NFT with its rarity rank, trait filters,
 * sorting, and which are minted already (minted ones open their NFT page).
 */
function CollectionGallery({ c, version }) {
  const top = useRef(null);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(24);
  const [sort, setSort] = useState('idx');
  const [status, setStatus] = useState('all');
  const [traits, setTraits] = useState({});
  const [q, setQ] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const traitQs = traitQuery(traits);
  useEffect(() => {
    let live = true;
    fetch(`/api/c/${encodeURIComponent(c.slug)}/items?all=1&page=${page}&limit=${limit}&sort=${sort}&status=${status}${traitQs}${q ? `&q=${encodeURIComponent(q)}` : ''}`, { cache: 'no-store' })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Could not load the collection');
        if (!live) return;
        setError('');
        setData(d);
        if (d.pages < page) setPage(d.pages);
      })
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [c.slug, page, limit, sort, status, traitQs, q, version]);

  const goPage = (p) => {
    setPage(p);
    top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const filter = (next) => {
    setTraits(next);
    setPage(1);
  };
  const filtered = Object.keys(traits).length > 0 || status !== 'all' || Boolean(q);
  const search = useCallback((v) => {
    setQ(v);
    setPage(1);
  }, []);

  return (
    <div className="stack" ref={top}>
      <div className="row between wrap gap-s">
        <h3 className="section-title">The collection</h3>
        <span className="row wrap gap-s">
          {data && (
            <span className="note small">
              {filtered ? `${data.total.toLocaleString()} match` : `${data.total.toLocaleString()} NFTs`}
              {data.minted ? ` · ${data.minted.toLocaleString()} minted` : ''}
            </span>
          )}
          <MiniSearch value={q} onChange={search} label="Search the collection" />
          {data && <FilterButton traits={data.traits ?? []} picked={traits} onChange={filter} />}
          <select
            className="input sort-select"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            aria-label="Show"
          >
            <option value="all">All</option>
            <option value="available">Not minted yet</option>
            <option value="minted">Minted</option>
          </select>
          <select
            className="input sort-select"
            value={sort}
            onChange={(e) => {
              setSort(e.target.value);
              setPage(1);
            }}
            aria-label="Sort NFTs"
          >
            <option value="idx">In order</option>
            {data?.rarity && <option value="rarity">Rarest first</option>}
            {data?.rarity && <option value="rarity-desc">Most common first</option>}
          </select>
        </span>
      </div>
      <ActiveFilters picked={traits} onChange={filter} />
      {error && <p className="error">{error}</p>}
      {!data && !error && <Loader label="Loading the collection" />}
      {data && (
        <>
          {data.items.length ? (
            <div className="thumbs pick-grid">
              {data.items.map((it) => {
                const inner = (
                  <>
                    {it.image ? <Img src={it.image} alt={it.name} loading="lazy" /> : <span className="thumb-blank">🍬</span>}
                    {it.rank && <span className="rank-badge">#{it.rank}</span>}
                    {it.asset && <span className="minted-badge">Minted</span>}
                    <figcaption>{it.name}</figcaption>
                  </>
                );
                return it.asset ? (
                  <a key={it.idx} className="thumb" href={`/nft/${it.asset}`}>
                    {inner}
                  </a>
                ) : (
                  <figure key={it.idx} className="thumb">
                    {inner}
                  </figure>
                );
              })}
            </div>
          ) : (
            <p className="note">{q ? `Nothing matches “${q}”.` : 'Nothing matches those filters.'}</p>
          )}
          <Pager
            page={data.page}
            pages={data.pages}
            onPage={goPage}
            limit={limit}
            total={data.total}
            onLimit={(n) => {
              setLimit(n);
              setPage(1);
            }}
          />
        </>
      )}
    </div>
  );
}

/** "Pick your NFT" (collections where buyers pick): the unminted NFTs, with trait filters, sorting and a mint sweep. */
function PickGrid({ c, picked, onPick, version, onMinted }) {
  const me = useMe();
  const ref = useRef_(c.slug);
  const top = useRef(null);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(24);
  const [sort, setSort] = useState('idx');
  const [traits, setTraits] = useState({});
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [sweep, setSweep] = useState(false);
  const [job, setJob] = useState(null);
  const [tick, setTick] = useState(0);
  const [q, setQ] = useState('');
  const livePhase = c.phases.find((p) => p.state === 'live');
  const traitQs = traitQuery(traits);
  useEffect(() => {
    let live = true;
    fetch(`/api/c/${encodeURIComponent(c.slug)}/items?page=${page}&limit=${limit}&sort=${sort}${traitQs}${q ? `&q=${encodeURIComponent(q)}` : ''}`, { cache: 'no-store' })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Could not load the NFTs');
        if (!live) return;
        setError('');
        setData(d);
        if (d.pages < page) setPage(d.pages);
      })
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [c.slug, page, limit, sort, traitQs, q, version, tick]);
  const search = useCallback((v) => {
    setQ(v);
    setPage(1);
  }, []);

  function goPage(p) {
    setPage(p);
    top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const filter = (next) => {
    setTraits(next);
    setPage(1);
  };

  return (
    <div className="stack" ref={top}>
      <div className="row between wrap gap-s">
        <h3 className="section-title">Pick your NFT</h3>
        <span className="row wrap gap-s">
          {data && (
            <span className="note small">
              {data.total.toLocaleString()} {Object.keys(traits).length || q ? 'match' : 'left to mint'}
            </span>
          )}
          <MiniSearch value={q} onChange={search} label="Search NFTs left to mint" />
          {data && <FilterButton traits={data.traits ?? []} picked={traits} onChange={filter} />}
          <select
            className="input sort-select"
            value={sort}
            onChange={(e) => {
              setSort(e.target.value);
              setPage(1);
            }}
            aria-label="Sort NFTs"
          >
            <option value="idx">In order</option>
            {data?.rarity && <option value="rarity">Rarest first</option>}
            {data?.rarity && <option value="rarity-desc">Most common first</option>}
          </select>
          {livePhase && !c.suspended && (
            <button type="button" className="btn primary small-btn" onClick={() => (me.authenticated ? setSweep(true) : me.login())}>
              Sweep
            </button>
          )}
        </span>
      </div>
      <ActiveFilters picked={traits} onChange={filter} />
      {error && <p className="error">{error}</p>}
      {!data && !error && <Loader label="Loading the NFTs" />}
      {data && (
        <>
          {data.items.length ? (
            <div className="thumbs pick-grid">
              {data.items.map((it) => (
                <button key={it.idx} type="button" className={`thumb${picked?.idx === it.idx ? ' on' : ''}`} onClick={() => onPick(picked?.idx === it.idx ? null : it)} aria-pressed={picked?.idx === it.idx}>
                  {it.image ? <Img src={it.image} alt={it.name} loading="lazy" /> : <span className="thumb-blank">🍬</span>}
                  {it.rank && <span className="rank-badge">#{it.rank}</span>}
                  <figcaption>{it.name}</figcaption>
                </button>
              ))}
            </div>
          ) : (
            <p className="note">{q ? `No unminted NFTs match “${q}”.` : 'No unminted NFTs match those traits.'}</p>
          )}
          <Pager
            page={data.page}
            pages={data.pages}
            onPage={goPage}
            limit={limit}
            total={data.total}
            onLimit={(n) => {
              setLimit(n);
              setPage(1);
            }}
          />
        </>
      )}
      {sweep && (
        <SweepModal
          c={c}
          source="mint"
          phase={livePhase?.idx}
          refCode={ref}
          traits={data?.traits ?? []}
          initial={traits}
          onClose={() => setSweep(false)}
          onStart={(j) => {
            setSweep(false);
            setJob(j);
          }}
        />
      )}
      {job && (
        <BatchModal
          job={job}
          onClose={(changed) => {
            setJob(null);
            if (changed) {
              setTick((t) => t + 1);
              onMinted();
            }
          }}
        />
      )}
    </div>
  );
}

/** The collection's links: brand icons where there is one (website, X, Discord…), titled pills otherwise. */
function Links({ c }) {
  const icons = [];
  const texts = [];
  if (c.website) icons.push({ icon: 'web', title: 'Website', url: c.website });
  if (c.x) icons.push({ icon: 'x', title: 'X', url: c.x });
  for (const l of c.links ?? []) {
    if (l.icon) icons.push({ icon: l.icon, title: l.label || brandIcon(l.icon)?.title || 'Link', url: l.url });
    else texts.push(l);
  }
  if (!icons.length && !texts.length) return null;
  return (
    <div className="col-links">
      {icons.map((l, i) => (
        <a key={`${l.url}-${i}`} className="icon-link-btn" href={l.url} target="_blank" rel="noopener noreferrer" title={l.title} aria-label={l.title}>
          <BrandIcon id={l.icon} size={17} />
        </a>
      ))}
      {texts.map((l, i) => (
        <a key={`${l.url}-${i}`} className="pill-s link-pill" href={l.url} target="_blank" rel="noopener noreferrer">
          <BrandIcon id="web" size={13} />
          {l.label}
        </a>
      ))}
    </div>
  );
}

/** Up to 3 lines, with "Read more" when the text is longer. */
function Description({ text }) {
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (el) setLong(el.scrollHeight > el.clientHeight + 2);
  }, [text]);
  return (
    <div className="col-desc">
      <p ref={ref} className={open ? 'desc' : 'desc clamp'}>
        {text}
      </p>
      {(long || open) && (
        <button type="button" className="link-btn" onClick={() => setOpen((o) => !o)}>
          {open ? 'Show less' : 'Read more'}
        </button>
      )}
    </div>
  );
}

/** Sell an NFT to the pool, or buy one from it: review, sign, done, in a popup. */
function PoolTrade({ c, trade, onClose }) {
  const me = useMe();
  const flow = useTxFlow(me.wallet, { prepareUrl: '/api/pool/prepare', submitUrl: '/api/pool/submit' });
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !me.wallet) return;
    started.current = true;
    flow.prepare({ collectionId: c.id, action: trade.action, asset: trade.asset });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.wallet]);
  const done = flow.stage === 'done';
  const title = trade.action === 'sell' ? `Sell ${trade.name || 'NFT'} to the pool` : `Buy ${trade.name || 'NFT'} from the pool`;
  return (
    <Modal title={title} onClose={() => onClose(done)}>
      {flow.stage === 'idle' && !flow.error ? (
        <Loader small label="Getting the pool price" />
      ) : (
        <TxSteps
          flow={flow}
          actionLabel={trade.action === 'sell' ? 'Sell' : 'Buy'}
          doneText={trade.action === 'sell' ? 'Sold! The payout is in your wallet.' : "Bought! It's in your wallet."}
          onDone={() => onClose(true)}
        />
      )}
      {flow.stage === 'idle' && flow.error && (
        <button type="button" className="btn ghost" onClick={() => onClose(false)}>
          Close
        </button>
      )}
    </Modal>
  );
}

/** The Candybook pool for a bonding-curve collection: prices, and the NFTs it is selling. */
function PoolStats({ pool }) {
  return (
    <div className="card stack pool-card">
      <h3 className="section-title">The pool</h3>
      <div className="pool-stats">
        <div className="pool-stat">
          <span className="note small block">Buy now</span>
          <span className="big">{usd(pool.buyUsd)}</span>
        </div>
        <div className="pool-stat">
          <span className="note small block">Sell back now</span>
          <span className="big">{pool.circulating ? usd(pool.sellNetUsd) : '—'}</span>
        </div>
        <div className="pool-stat">
          <span className="note small block">Pool balance</span>
          <span className="big">{pool.reserveUsd ? usd(pool.reserveUsd) : '$0'}</span>
        </div>
        <div className="pool-stat">
          <span className="note small block">NFTs for sale</span>
          <span className="big">{pool.poolItems.toLocaleString()}</span>
        </div>
      </div>
    </div>
  );
}

function PoolMarket({ c, version, onTraded }) {
  const me = useMe();
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(12);
  const [sort, setSort] = useState('new');
  const [traits, setTraits] = useState({});
  const [data, setData] = useState(null);
  const [trade, setTrade] = useState(null);
  const [sweep, setSweep] = useState(false);
  const [job, setJob] = useState(null);
  const [tick, setTick] = useState(0);
  const [q, setQ] = useState('');
  const traitQs = traitQuery(traits);
  const search = useCallback((v) => {
    setQ(v);
    setPage(1);
  }, []);
  useEffect(() => {
    let live = true;
    fetch(`/api/c/${encodeURIComponent(c.slug)}/pool?page=${page}&limit=${limit}&sort=${sort}${traitQs}${q ? `&q=${encodeURIComponent(q)}` : ''}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => live && !d.error && setData(d))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [c.slug, page, limit, sort, traitQs, q, version, tick]);
  if (!data || !data.all) return null;
  const filter = (next) => {
    setTraits(next);
    setPage(1);
  };
  return (
    <div className="stack">
      <div className="row between wrap gap-s">
        <h3 className="section-title">Buy from the pool</h3>
        <span className="row wrap gap-s">
          <span className="note small">
            {data.all.toLocaleString()} for sale · {usd(data.pool.buyUsd)} each now
          </span>
          <MiniSearch value={q} onChange={search} label="Search the pool" />
          <FilterButton traits={data.traits ?? []} picked={traits} onChange={filter} />
          <select
            className="input sort-select"
            value={sort}
            onChange={(e) => {
              setSort(e.target.value);
              setPage(1);
            }}
            aria-label="Sort pool NFTs"
          >
            <option value="new">Newest in the pool</option>
            <option value="old">Oldest in the pool</option>
            {data.rarity && <option value="rarity">Rarest first</option>}
          </select>
          {!c.suspended && (
            <button type="button" className="btn primary small-btn" onClick={() => (me.authenticated ? setSweep(true) : me.login())}>
              Sweep
            </button>
          )}
        </span>
      </div>
      <ActiveFilters picked={traits} onChange={filter} />
      {data.items.length ? (
        <div className="thumbs">
          {data.items.map((it) => (
            <div key={it.asset} className="thumb-actions">
              <a className="thumb" href={`/nft/${it.asset}`}>
                {it.image ? <Img src={it.image} alt={it.name || ''} loading="lazy" /> : <span className="thumb-blank">🍬</span>}
                {it.rank && <span className="rank-badge">#{it.rank}</span>}
                <figcaption>{it.name}</figcaption>
              </a>
              <button type="button" className="btn primary small-btn" disabled={it.busy} onClick={() => (me.authenticated ? setTrade({ action: 'buy', asset: it.asset, name: it.name }) : me.login())}>
                {it.busy ? 'Being bought…' : me.authenticated ? `Buy ${usd(data.pool.buyUsd)}` : 'Sign in to buy'}
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className="note">{q ? `No pool NFTs match “${q}”.` : 'No pool NFTs match those traits.'}</p>
      )}
      <Pager
        page={data.page}
        pages={data.pages}
        onPage={setPage}
        limit={limit}
        total={data.total}
        onLimit={(n) => {
          setLimit(n);
          setPage(1);
        }}
      />
      {trade && (
        <PoolTrade
          c={c}
          trade={trade}
          onClose={(done) => {
            setTrade(null);
            if (done) onTraded();
          }}
        />
      )}
      {sweep && (
        <SweepModal
          c={c}
          source="pool"
          traits={data.traits ?? []}
          initial={traits}
          onClose={() => setSweep(false)}
          onStart={(j) => {
            setSweep(false);
            setJob(j);
          }}
        />
      )}
      {job && (
        <BatchModal
          job={job}
          onClose={(changed) => {
            setJob(null);
            if (changed) {
              setTick((t) => t + 1);
              onTraded();
            }
          }}
        />
      )}
    </div>
  );
}

/** "5m ago", "3h ago", "2d ago", then the date. */
function ago(at) {
  const t = new Date(at).getTime();
  if (Number.isNaN(t)) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d ago`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** "Recently minted": who minted what, newest first, with search (name or wallet) and pages. */
function RecentMints({ c, version }) {
  const top = useRef(null);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(12);
  const [q, setQ] = useState('');
  const [data, setData] = useState(null);
  const search = useCallback((v) => {
    setQ(v);
    setPage(1);
  }, []);
  useEffect(() => {
    let live = true;
    fetch(`/api/c/${encodeURIComponent(c.slug)}/minted?page=${page}&limit=${limit}${q ? `&q=${encodeURIComponent(q)}` : ''}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (!live || d.error) return;
        setData(d);
        if (d.pages && d.pages < page) setPage(d.pages);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [c.slug, page, limit, q, version, c.minted]);
  if (!data || (!data.total && !q)) return null;
  const goPage = (p) => {
    setPage(p);
    top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  return (
    <div className="stack" ref={top}>
      <div className="row between wrap gap-s">
        <h3 className="section-title">Recently minted</h3>
        <span className="row wrap gap-s">
          <span className="note small">
            {data.total.toLocaleString()} {q ? 'match' : 'minted'}
          </span>
          <MiniSearch value={q} onChange={search} placeholder="Search name, # or wallet" label="Search recent mints" />
        </span>
      </div>
      {data.items.length ? (
        <div className="thumbs pick-grid">
          {data.items.map((it) => (
            <a key={it.asset} className="thumb recent-mint" href={`/nft/${it.asset}`}>
              {it.image ? <Img src={it.image} alt={it.name || ''} loading="lazy" /> : <span className="thumb-blank">🍬</span>}
              <figcaption>
                <span className="recent-name">{it.name || 'Minted NFT'}</span>
                <span className="recent-meta">
                  {short(it.wallet)} · {ago(it.at)}
                </span>
              </figcaption>
            </a>
          ))}
        </div>
      ) : (
        <p className="note">No mints match “{q}”.</p>
      )}
      <Pager
        page={data.page}
        pages={data.pages}
        onPage={goPage}
        limit={limit}
        total={data.total}
        onLimit={(n) => {
          setLimit(n);
          setPage(1);
        }}
      />
    </div>
  );
}

function ShareBox({ c }) {
  const me = useMe();
  const [origin, setOrigin] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => setOrigin(window.location.origin), []);
  if (!c.referralPct || c.phase === 'ended' || !me.authenticated || !me.wallet) return null;
  const link = `${origin}/c/${c.slug}?ref=${me.wallet}`;
  return (
    <div className="card stack">
      <h3 className="section-title">Share and earn {c.referralPct}%</h3>
      <p className="note small">Earn {c.referralPct}% of the mint price, paid straight to your wallet, for every mint through your link. You need ${symbol} in your wallet to receive it.</p>
      <div className="row">
        <input className="input mono grow" readOnly value={link} />
        <button
          type="button"
          className="btn ghost small-btn"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(link);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            } catch {
              // copy by hand
            }
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

function YourNfts({ c, version, pool, onTraded }) {
  const me = useMe();
  const api = useApi();
  const [nfts, setNfts] = useState(null);
  const [error, setError] = useState('');
  const pager = usePagedList(nfts, 12);
  const [trade, setTrade] = useState(null);
  const [job, setJob] = useState(null);
  const [bulk, setBulk] = useState(false);
  useEffect(() => {
    if (!me.authenticated || !me.wallet || !c.collectionAddress) return;
    api(`/api/my-nfts?collection=${c.collectionAddress}`)
      .then((d) => setNfts(d.nfts))
      .catch((e) => setError(e.message));
  }, [api, c.collectionAddress, me.authenticated, me.wallet, version]);
  if (!me.authenticated || !c.collectionAddress) return null;
  if (error) return <p className="note small">{error}</p>;
  if (!nfts?.length) return null;
  return (
    <div className="stack">
      <div className="row between wrap gap-s">
        <h3 className="section-title">Your NFTs ({nfts.length})</h3>
        {nfts.length > 1 && (
          <button type="button" className="btn ghost small-btn" onClick={() => setBulk(true)}>
            List several
          </button>
        )}
      </div>
      <div className="thumbs">
        {pager.rows.map((n) => (
          <div key={n.id} className="thumb-actions">
            <a className="thumb" href={`/nft/${n.id}`}>
              {n.image ? <Img src={n.image} alt={n.name} loading="lazy" /> : <span className="thumb-blank">🍬</span>}
              <figcaption>{n.name}</figcaption>
            </a>
            <div className="row gap-xs">
              <button type="button" className="btn primary small-btn grow" onClick={() => setJob({ ...jobs.list(n, c.royaltyPct), asset: n.id })}>
                List
              </button>
              {pool && pool.circulating > 0 && (
                <button type="button" className="btn ghost small-btn grow" onClick={() => setTrade({ action: 'sell', asset: n.id, name: n.name })}>
                  Sell {usd(pool.sellNetUsd)}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      <Pager page={pager.page} pages={pager.pages} onPage={pager.setPage} limit={pager.limit} onLimit={pager.setLimit} total={pager.total} />
      {bulk && (
        <BulkListModal
          nfts={nfts}
          royaltyPct={c.royaltyPct}
          onClose={(done) => {
            setBulk(false);
            if (done) onTraded();
          }}
        />
      )}
      {job && (
        <MarketModal
          job={job}
          onClose={(done) => {
            const listed = job.asset;
            setJob(null);
            if (done) {
              setNfts((list) => (list ?? []).filter((x) => x.id !== listed));
              onTraded();
            }
          }}
        />
      )}
      {trade && (
        <PoolTrade
          c={c}
          trade={trade}
          onClose={(done) => {
            const sold = trade.asset;
            setTrade(null);
            if (done) {
              // The NFT index can take a moment to notice; drop the sold NFT from the list right away.
              setNfts((list) => (list ?? []).filter((x) => x.id !== sold));
              onTraded();
            }
          }}
        />
      )}
    </div>
  );
}

function Daily({ daily }) {
  if (!daily.length) return <p className="note">No mints yet.</p>;
  const max = Math.max(...daily.map((d) => d.mints), 1);
  return (
    <div className="bars" role="img" aria-label="Mints per day">
      {daily.map((d) => (
        <div key={d.day} className="bars-col" title={`${d.day}: ${d.mints} mints, ${usd(d.volumeUsd)}`}>
          <span className="bars-val">{d.mints}</span>
          <span className="bars-bar" style={{ height: `${Math.max(4, (d.mints / max) * 100)}%` }} />
          <span className="bars-day">{d.day.slice(5)}</span>
        </div>
      ))}
    </div>
  );
}

function WalletList({ title, rows, right, empty }) {
  return (
    <div className="card stack">
      <h3 className="section-title">{title}</h3>
      {rows.length ? (
        <ul className="list">
          {rows.map((r, i) => (
            <li key={`${r.wallet}-${i}`}>
              <a className="mono" href={solscanAccount(r.wallet)} target="_blank" rel="noopener noreferrer">
                {short(r.wallet)}
              </a>
              <span className="note small">{right(r)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="note">{empty}</p>
      )}
    </div>
  );
}

function Analytics({ a, referrals }) {
  const [trait, setTrait] = useState(0);
  return (
    <div className="stack">
      <div className="stats">
        <div className="stat">
          <p className="label">Minted</p>
          <p className="big-num">{a.filledPct}%</p>
          <p className="note small">
            {a.minted.toLocaleString()} of {a.supply.toLocaleString()}
            {a.airdrops ? ` (${a.airdrops} airdropped)` : ''}
          </p>
        </div>
        <div className="stat">
          <p className="label">Buyers</p>
          <p className="big-num">{a.buyers.toLocaleString()}</p>
          <p className="note small">{a.avgPerBuyer} each on average</p>
        </div>
        <div className="stat">
          <p className="label">Mint volume</p>
          <p className="big-num">{usd(a.volumeUsd)}</p>
          <p className="note small">in ${symbol}</p>
        </div>
        <div className="stat">
          <p className="label">Left</p>
          <p className="big-num">{a.remaining.toLocaleString()}</p>
          <p className="note small">Holder-rate mints: {a.holderMints}</p>
        </div>
      </div>
      {a.phases.length > 1 && (
        <div className="card stack">
          <h3 className="section-title">By phase</h3>
          <ul className="list">
            {a.phases.map((p) => (
              <li key={p.idx}>
                <span>{p.name}</span>
                <span className="note small">
                  {p.mints.toLocaleString()} mints · {usd(p.volumeUsd)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="card stack">
        <h3 className="section-title">Mints per day</h3>
        <Daily daily={a.daily} />
      </div>
      <div className="grid2">
        <WalletList title="Recent mints" rows={a.recent} right={(r) => `${r.airdrop ? 'Airdrop · ' : ''}${new Date(r.at).toLocaleString()}`} empty="No mints yet." />
        <WalletList title="Top minters" rows={a.topMinters} right={(r) => r.mints} empty="No mints yet." />
        {referrals && <WalletList title="Top referrers" rows={a.topReferrers} right={(r) => `${r.mints} mints`} empty="No referral mints yet." />}
      </div>
      {a.traits.length > 0 && (
        <div className="card stack">
          <h3 className="section-title">Traits</h3>
          <div className="row wrap gap-s">
            {a.traits.map((t, i) => (
              <button key={t.trait} type="button" className={`preset tab ${i === trait ? 'on' : ''}`} onClick={() => setTrait(i)}>
                {t.trait}
              </button>
            ))}
          </div>
          <ul className="trait-grid">
            {a.traits[trait].values.map((v, _, all) => (
              <li key={v.value}>
                <span className="row between gap-s">
                  <span className="trait-value">{v.value}</span>
                  <span className="note small">{v.pct}%</span>
                </span>
                <span className="bar" aria-hidden="true">
                  {/* Scaled to the most common value, so differences are easy to see. */}
                  <span style={{ width: `${Math.max(3, Math.min(100, (v.pct / Math.max(...all.map((x) => x.pct), 1)) * 100))}%` }} />
                </span>
                <span className="note small">{v.count.toLocaleString()} NFTs</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** The wide banner: a candy shimmer until the picture has loaded. */
function Banner({ src }) {
  const [ready, setReady] = useState(!src);
  useEffect(() => {
    if (!src) return setReady(true);
    setReady(false);
    const img = new Image();
    img.onload = img.onerror = () => setReady(true);
    img.src = src;
    return () => {
      img.onload = img.onerror = null;
    };
  }, [src]);
  return <div className={ready ? 'hero-banner' : 'hero-banner loading'} style={src && ready ? { backgroundImage: `url(${src})` } : undefined} />;
}

const STANDARD_LABEL = { core: 'Metaplex Core', legacy: 'Metaplex Legacy', compressed: 'Compressed', pnft: 'Programmable NFT' };

/**
 * A third-party collection (launched somewhere else): marketplace only. Holders list from "Your NFTs"
 * or the NFT's page; there's no mint, pool, referral link or mint analytics.
 */
function ExternalCollection({ c, version, onTraded }) {
  return (
    <div className="stack">
      <Banner src={c.banner} />
      <div className={`col-head${c.image ? ' with-cover' : ''}`}>
        {c.image && <Img className="col-cover" src={c.image} alt="" />}
        <div className="stack tight grow col-head-text">
          <h1 className="page-title flush">
            {c.name}
            {c.verified && <VerifiedIcon size={28} />}
          </h1>
          {c.description && <Description text={c.description} />}
          <Links c={c} />
          <div className="row wrap gap-s">
            <span className="pill-s" title="This collection wasn't launched on Candybook. Its NFTs can be listed, bought and offered on here.">
              Third-party collection
            </span>
            {c.collectionAddress && (
              <a className="pill-s" href={solscanAccount(c.collectionAddress)} target="_blank" rel="noopener noreferrer">
                On-chain
              </a>
            )}
            <span className="pill-s">{STANDARD_LABEL[c.standard] ?? 'NFT'}</span>
            <WatchStar collectionId={c.id} />
            <AlertButton c={c} />
            <ReportButton c={c} />
            {c.claimed ? (
              <span className="pill-s" title="The team behind this collection proved they own it">
                Claimed by its team
              </span>
            ) : (
              <a className="pill-s" href={`/projects/claim/${c.slug}`}>
                Your project? Claim it
              </a>
            )}
          </div>
        </div>
      </div>
      {c.suspended && (
        <div className="suspended-banner" role="alert">
          <strong>Suspended by Candybook.</strong> Trading is paused{c.suspendedReason ? `: ${c.suspendedReason.replace(/[.!?]*$/, '')}.` : '.'} You can still cancel your listings and offers.
        </div>
      )}
      <p className="note small">
        Not launched on Candybook: check the collection address before you buy. Royalties set on each NFT are paid to its creators on every sale.
      </p>
      <CollectionUpdates slug={c.slug} />
      <HolderListings c={c} version={version} onTraded={onTraded} />
      <YourNfts c={c} version={version} pool={null} onTraded={onTraded} />
      <CollectionMarket c={c} version={version} onTraded={onTraded} />
    </div>
  );
}

export default function CollectionView({ slug }) {
  const ref = useRef_(slug);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const [picked, setPicked] = useState(null);
  const load = useCallback(() => {
    fetch(`/api/c/${encodeURIComponent(slug)}`, { cache: 'no-store' })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Not found');
        setData(d);
      })
      .catch((e) => setError(e.message));
  }, [slug]);
  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [load]);
  // After a pool trade: new prices, pool list and your NFTs.
  const refresh = () => {
    load();
    setVersion((v) => v + 1);
  };

  if (error && !data) return <LoadError error={error} what="collection" />;
  if (!data) return <Loader page label="Loading the collection" />;
  const c = data.collection;
  if (c.external) return <ExternalCollection c={c} version={version} onTraded={refresh} />;
  return (
    <div className="stack">
      <Banner src={c.banner} />
      <div className={`col-head${c.image ? ' with-cover' : ''}`}>
        {c.image && <Img className="col-cover" src={c.image} alt="" />}
        <div className="stack tight grow col-head-text">
          <h1 className="page-title flush">
            {c.name}
            {c.verified && <VerifiedIcon size={28} />}
          </h1>
          {c.description && <Description text={c.description} />}
          <Links c={c} />
          <div className="row wrap gap-s">
            <a className="pill-s" href={`/u/${c.creator}`} title="See this creator's profile">
              by {c.creatorProfile ? `@${c.creatorProfile.handle}` : short(c.creator)}
              {c.creatorProfile && <VerifiedIcon size={13} title="Verified creator: this wallet proved it runs this X account" />}
            </a>
            {c.collectionAddress && (
              <a className="pill-s" href={solscanAccount(c.collectionAddress)} target="_blank" rel="noopener noreferrer">
                On-chain
              </a>
            )}
            {c.escrow && (
              <span className="pill-s protected-pill" title="The creator's share of mint money is held by Candybook: half is paid when the mint ends, half 14 days later.">
                <ShieldIcon /> Protected
              </span>
            )}
            <span className="pill-s">{c.royaltyPct}% royalty</span>
            <span className="pill-s">{STANDARD_LABEL[c.standard] ?? 'Metaplex Core'}</span>
            <WatchStar collectionId={c.id} />
            {c.phase === 'upcoming' && c.status === 'LIVE' && <RemindButton collectionId={c.id} />}
            <AlertButton c={c} />
            <ReportButton c={c} />
          </div>
        </div>
      </div>
      {c.suspended && (
        <div className="suspended-banner" role="alert">
          <strong>Suspended by Candybook.</strong> Minting and trading are paused{c.suspendedReason ? `: ${c.suspendedReason.replace(/[.!?]*$/, '')}.` : '.'} You can still cancel your listings and offers.
        </div>
      )}
      <div className="col-grid">
        <div className="stack">
          {data.pool && <PoolMarket c={c} version={version} onTraded={refresh} />}
          <HolderListings c={c} version={version} onTraded={refresh} />
          {c.hidden ? (
            <div className="stack tight">
              <div className="thumbs">
                {c.hiddenImage && (
                  <figure className="thumb">
                    <Img src={c.hiddenImage} alt="Hidden" />
                    <figcaption>Revealed later</figcaption>
                  </figure>
                )}
              </div>
              <p className="note small">The art is hidden until the creator reveals it.</p>
            </div>
          ) : c.mintMode === 'pick' && c.status === 'LIVE' && c.minted < c.supply ? (
            <PickGrid
              c={c}
              picked={picked}
              onPick={setPicked}
              version={version}
              onMinted={() => {
                setPicked(null);
                load();
                setVersion((v) => v + 1);
              }}
            />
          ) : (
            <CollectionGallery c={c} version={version} />
          )}
          <YourNfts c={c} version={version} pool={data.pool} onTraded={refresh} />
          <CollectionMarket c={c} version={version} onTraded={refresh} refCode={ref} />
        </div>
        <div className="stack mint-col">
          <MintPanel
            c={c}
            pool={data.pool}
            picked={picked}
            onUnpick={() => setPicked(null)}
            onMinted={() => {
              setPicked(null);
              load();
              setVersion((v) => v + 1);
            }}
          />
          {data.pool && <PoolStats pool={data.pool} />}
          <ShareBox c={c} />
        </div>
      </div>
      <CollectionUpdates slug={c.slug} />
      <RecentMints c={c} version={version} />
      <h2 className="section-title big">Analytics</h2>
      <Analytics a={data.analytics} referrals={c.referralPct > 0} />
    </div>
  );
}
