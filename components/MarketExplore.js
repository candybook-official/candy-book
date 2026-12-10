'use client';

import { useEffect, useState } from 'react';
import { short, solscanAccount, solscanTx, useMe, usd } from './client';
import Pager from './Pager';
import Loader from './Loader';
import Img from './Img';
import VerifiedIcon from './VerifiedIcon';
import { BatchModal, MarketModal, TraitChips, jobs } from './Market';
import { AuctionStrip } from './Auctions';

// The marketplace page: totals; the newest holder listings, pool NFTs for sale and top offers (each a
// page at a time); collections with something for sale (ranked by floor, top offer, listed, volume);
// and the activity log of every marketplace transaction.

const SORTS = [
  ['volume', 'Top volume'],
  ['floor', 'Lowest floor'],
  ['listed', 'Most listed'],
  ['new', 'Newest'],
];

const money = (v) => (v == null ? '—' : usd(v));

export default function MarketExplore() {
  const me = useMe();
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [sort, setSort] = useState('volume');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [job, setJob] = useState(null);
  const [tick, setTick] = useState(0);

  // Search as you type, a moment after the last key.
  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(q.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    let live = true;
    const qs = new URLSearchParams({ page: String(page), limit: String(limit), sort, q: query, me: me.wallet || '' });
    fetch(`/api/market/overview?${qs}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (!live) return;
        if (d.error) setError(d.error);
        else {
          setError('');
          setData(d);
        }
      })
      .catch(() => live && setError("Couldn't load the marketplace. Try again."));
    return () => {
      live = false;
    };
  }, [page, limit, sort, query, me.wallet, tick]);

  if (error && !data) return <p className="error">{error}</p>;
  if (!data) return <Loader label="Loading the marketplace" />;

  return (
    <div className="stack market-page">
      <div className="market-stats">
        <div className="pool-stat">
          <span className="note small block">Total volume</span>
          <span className="big">{usd(data.totals.volumeUsd)}</span>
        </div>
        <div className="pool-stat">
          <span className="note small block">Sales</span>
          <span className="big">{data.totals.sales.toLocaleString()}</span>
        </div>
        <div className="pool-stat">
          <span className="note small block">Listed now</span>
          <span className="big">{data.totals.listed.toLocaleString()}</span>
        </div>
        <div className="pool-stat">
          <span className="note small block">Collections</span>
          <span className="big">{data.total.toLocaleString()}</span>
        </div>
      </div>

      <AuctionStrip title="Live auctions" version={tick} />
      <FeedBlock kind="listings" title="Newest listings" version={tick} onJob={setJob} />
      <FeedBlock kind="pool" title="For sale in the pools" version={tick} onJob={setJob} />
      <FeedBlock kind="offers" title="Top offers" version={tick} onJob={setJob} />

      <section className="stack">
        <div className="row between wrap gap-s">
          <h2 className="section-title">Collections</h2>
          <div className="row gap-s wrap">
            <input className="input market-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search collections" aria-label="Search collections" />
            <select
              className="input sort-select"
              value={sort}
              onChange={(e) => {
                setSort(e.target.value);
                setPage(1);
              }}
              aria-label="Sort collections"
            >
              {SORTS.map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        </div>
        {data.collections.length ? (
          <div className="market-table card">
            <div className="market-row head" aria-hidden="true">
              <span>#</span>
              <span>Collection</span>
              <span>Floor</span>
              <span>Top offer</span>
              <span>Listed</span>
              <span>Volume</span>
              <span>Sales</span>
            </div>
            {data.collections.map((c, i) => (
              <a key={c.slug} className="market-row" href={`/c/${c.slug}#market`}>
                <span className="rank">{(data.page - 1) * data.limit + i + 1}</span>
                <span className="market-name">
                  {c.image ? <Img className="mini" src={c.image} alt="" /> : <span className="mini thumb-blank">🍬</span>}
                  <strong>
                    {c.name}
                    {c.verified && <VerifiedIcon size={14} />}
                    {c.external && (
                      <span className="note small block" title="Not launched on Candybook">
                        Third-party
                      </span>
                    )}
                  </strong>
                </span>
                <span data-label="Floor">
                  {money(c.floorUsd)}
                  {c.floorSource === 'mint' && <span className="note small block">mint price</span>}
                </span>
                <span data-label="Top offer">{money(c.topOfferUsd)}</span>
                <span data-label="Listed">{c.listed.toLocaleString()}</span>
                <span data-label="Volume">{usd(c.volumeUsd)}</span>
                <span data-label="Sales">{c.sales.toLocaleString()}</span>
              </a>
            ))}
          </div>
        ) : (
          <p className="note">{query ? 'No collections match that search.' : 'Nothing listed right now. Collections show up here while they have NFTs for sale.'}</p>
        )}
        <Pager page={data.page} pages={data.pages} onPage={setPage} limit={limit} onLimit={(n) => (setLimit(n), setPage(1))} total={data.total} />
      </section>
      <ActivityLog version={tick} />
      {job &&
        (job.batch ? (
          <BatchModal
            job={job}
            onClose={(done) => {
              setJob(null);
              if (done) setTick((t) => t + 1);
            }}
          />
        ) : (
          <MarketModal
            job={job}
            onClose={(done) => {
              setJob(null);
              if (done) setTick((t) => t + 1);
            }}
          />
        ))}
    </div>
  );
}

/**
 * A marketplace-wide block, a page at a time: the newest holder listings ("listings"), NFTs the
 * bonding-curve pools are selling ("pool"), or the highest open offers ("offers"). Hidden when empty.
 */
function FeedBlock({ kind, title, version, onJob }) {
  const me = useMe();
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(kind === 'offers' ? 10 : 12);
  const [data, setData] = useState(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/market/feed?kind=${kind}&page=${page}&limit=${limit}&me=${me.wallet || ''}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => live && !d.error && setData(d))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [kind, page, limit, me.wallet, version]);
  if (!data || !data.total) return null;
  const need = (fn) => (me.authenticated ? fn() : me.login());

  return (
    <section className="stack">
      <div className="row between wrap gap-s">
        <h2 className="section-title">{title}</h2>
        <span className="note small">{data.total.toLocaleString()}</span>
      </div>
      {kind === 'offers' ? (
        <div className="market-table card">
          {data.rows.map((o) => (
            <div key={o.id} className="admin-row">
              <span className="log-item">
                <strong>
                  {usd(o.usdNow)} <span className="note small">({o.tokens})</span>
                </strong>
                <span className="note small block">
                  {o.asset ? <a href={`/nft/${o.asset}`}>For {o.nftName || short(o.asset)}</a> : <a href={`/c/${o.slug}#market`}>{o.traits ? 'NFTs with traits' : 'Any NFT'}</a>} ·{' '}
                  <a href={`/c/${o.slug}#market`}>
                    {o.collectionName}
                    {o.verified && <VerifiedIcon size={12} />}
                  </a>
                  {o.left > 1 ? ` · wants ${o.left}` : ''} · by <Wallet a={o.wallet} />
                </span>
                <TraitChips traits={o.traits} />
              </span>
              {o.mine ? (
                <button type="button" className="btn ghost small-btn" disabled={o.busy} onClick={() => onJob(jobs.cancelOffer(o))}>
                  Cancel
                </button>
              ) : o.asset ? (
                <a className="btn ghost small-btn" href={`/nft/${o.asset}`}>
                  View
                </a>
              ) : (
                <button type="button" className="btn primary small-btn" disabled={o.busy} onClick={() => need(() => onJob(jobs.acceptPick(o, { collectionAddress: o.collectionAddress, slug: o.slug })))}>
                  {o.busy ? 'Busy…' : 'Accept'}
                </button>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="thumbs">
          {data.rows.map((l) => (
            <div key={l.id ?? l.asset} className="thumb-actions">
              <a className="thumb" href={`/nft/${l.asset}`}>
                {l.image ? <Img src={l.image} alt={l.name || ''} loading="lazy" /> : <span className="thumb-blank">🍬</span>}
                <figcaption>
                  {l.name}
                  <span className="note small block">
                    {l.collectionName}
                    {l.verified && <VerifiedIcon size={12} />}
                  </span>
                </figcaption>
              </a>
              {l.mine ? (
                <a className="btn ghost small-btn" href={`/nft/${l.asset}`}>
                  Yours · {usd(l.usd)}
                </a>
              ) : (
                <button
                  type="button"
                  className="btn primary small-btn"
                  disabled={l.busy}
                  onClick={() => need(() => onJob(kind === 'pool' ? jobs.poolBuy(l.collectionId, l.asset, l.name) : jobs.buy(l)))}
                >
                  {l.busy ? 'Being bought…' : `Buy ${l.usd != null ? usd(l.usd) : ''}`}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      <Pager page={data.page} pages={data.pages} onPage={setPage} limit={limit} onLimit={(n) => (setLimit(n), setPage(1))} total={data.total} />
    </section>
  );
}

const KIND_CLASS = { buy: 'sale', accept: 'sale', list: 'list', offer: 'offer', delist: 'cancel', cancel_offer: 'cancel', auction: 'list', bid: 'offer', cancel_auction: 'cancel' };

function Wallet({ a }) {
  if (!a) return <span className="note">—</span>;
  return (
    <a className="mono" href={solscanAccount(a)} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>
      {short(a)}
    </a>
  );
}

/** Every marketplace transaction (listings, sales, offers, cancels), newest first, a page at a time. */
function ActivityLog({ version }) {
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [data, setData] = useState(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/market/log?page=${page}&limit=${limit}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => live && !d.error && setData(d))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [page, limit, version]);
  return (
    <section className="stack">
      <h2 className="section-title">Activity</h2>
      {!data ? (
        <Loader small label="Loading activity" />
      ) : data.rows.length ? (
        <>
          <div className="market-table card">
            <div className="log-row head" aria-hidden="true">
              <span>Event</span>
              <span>Item</span>
              <span>Price</span>
              <span>From</span>
              <span>To</span>
              <span>When</span>
            </div>
            {data.rows.map((r) => (
              <div key={r.signature} className="log-row">
                <span>
                  <span className={`log-kind ${KIND_CLASS[r.kind] ?? ''}`}>{r.label}</span>
                </span>
                <span className="market-name">
                  {r.image ? <Img className="mini" src={r.image} alt="" /> : <span className="mini thumb-blank">🍬</span>}
                  <span className="log-item">
                    {r.asset ? <a href={`/nft/${r.asset}`}>{r.name || short(r.asset)}</a> : <a href={`/c/${r.slug}#market`}>Any NFT</a>}
                    <a className="note small block" href={`/c/${r.slug}#market`}>
                      {r.collectionName}
                      {r.verified && <VerifiedIcon size={12} />}
                    </a>
                  </span>
                </span>
                <span data-label="Price">{r.usd ? usd(r.usd) : '—'}</span>
                <span data-label="From">
                  <Wallet a={r.from} />
                </span>
                <span data-label="To">
                  <Wallet a={r.to} />
                </span>
                <span data-label="When">
                  <a href={solscanTx(r.signature)} target="_blank" rel="noopener noreferrer" title="View on Solscan">
                    {ago(r.at)} ↗
                  </a>
                </span>
              </div>
            ))}
          </div>
          <Pager page={data.page} pages={data.pages} onPage={setPage} limit={limit} onLimit={(n) => (setLimit(n), setPage(1))} total={data.total} />
        </>
      ) : (
        <p className="note">No marketplace activity yet.</p>
      )}
    </section>
  );
}

function ago(at) {
  const t = new Date(at).getTime();
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
