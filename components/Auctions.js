'use client';

import { useEffect, useState } from 'react';
import { short, solscanAccount, symbol, useMe, usd } from './client';
import Img from './Img';
import Loader from './Loader';

/*
 * Timed auctions: the box on an NFT's page (highest bid, countdown, bids), the strip of live auctions on
 * collection pages and the marketplace, and "your auctions / your bids" on the wallet page.
 */

/** Ticks every second while mounted (for countdowns). */
function useNow(every = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(t);
  }, [every]);
  return now;
}

/** "2d 4h", "3h 12m", "4m 09s", or "Ended". */
export function timeLeft(at, now) {
  const ms = new Date(at).getTime() - now;
  if (!Number.isFinite(ms)) return '';
  if (ms <= 0) return 'Ended';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${String(s % 60).padStart(2, '0')}s`;
}

function Countdown({ at, className = '' }) {
  const now = useNow(1000);
  const ms = new Date(at).getTime() - now;
  return <span className={`${className}${ms > 0 && ms < 5 * 60_000 ? ' ending' : ''}`}>{timeLeft(at, now)}</span>;
}

/** An NFT page's auction: highest bid, time left, bid button (or cancel for the seller), and the bids so far. */
export function AuctionBox({ a, name, onBid, onCancel }) {
  const now = useNow(1000);
  const ended = !a.endsAt || new Date(a.endsAt).getTime() <= now || a.status !== 'ACTIVE';
  const leading = a.top?.mine;
  return (
    <div className="stack auction-box">
      <div className="auction-head">
        <span className="pill-s auction-tag">🔨 Auction</span>
        <span className="note small">
          {ended ? 'Ended' : 'Ends in'} {!ended && <Countdown at={a.endsAt} className="auction-time" />}
        </span>
      </div>
      <div className="auction-nums">
        <span>
          <span className="note small block">{a.top ? 'Highest bid' : 'Starting price'}</span>
          <span className="big-num">{usd(a.top ? a.top.usd : a.startUsd)}</span>
          <span className="note small block">
            {a.top ? (
              <>
                {a.top.tokens} ${symbol} by {a.top.mine ? 'you' : short(a.top.wallet)}
              </>
            ) : (
              'No bids yet'
            )}
          </span>
        </span>
        <span>
          <span className="note small block">Bids</span>
          <span className="big-num">{a.bids}</span>
        </span>
      </div>
      {ended ? (
        <p className="note">{a.top ? `The auction is over. ${name || 'The NFT'} is going to the highest bidder now.` : "The auction is over with no bids. It's going back to the seller."}</p>
      ) : a.mine ? (
        <div className="row between wrap gap-s">
          <span className="note small">{a.bids ? "You can't cancel once someone has bid. The highest bid wins when it ends." : 'You can cancel until someone bids.'}</span>
          {!a.bids && (
            <button type="button" className="btn ghost" disabled={a.busy} onClick={onCancel}>
              Cancel auction
            </button>
          )}
        </div>
      ) : (
        <div className="row between wrap gap-s">
          <span className="note small">{leading ? "You're the highest bidder." : `Next bid: at least ${usd(a.minNextUsd)}`}</span>
          <button type="button" className="btn primary" disabled={a.busy} onClick={onBid}>
            {leading ? 'Raise your bid' : 'Place a bid'}
          </button>
        </div>
      )}
      {a.history.length > 0 && (
        <div className="stack tight">
          <h3 className="label">Bids</h3>
          <ul className="list">
            {a.history.map((b) => (
              <li key={b.id}>
                <a className="mono small" href={solscanAccount(b.wallet)} target="_blank" rel="noopener noreferrer">
                  {b.mine ? 'you' : short(b.wallet)}
                </a>
                <span className="note small">
                  <strong className={b.status === 'ACTIVE' || b.status === 'WON' ? '' : 'struck'}>{usd(b.usd)}</strong>
                  {b.status === 'WON' ? ' · won' : b.status === 'REFUNDING' || b.status === 'REFUNDED' ? ' · outbid' : ''}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="note small">A bid in the last 5 minutes adds 5 more minutes. Outbid bids go back to the bidder automatically.</p>
    </div>
  );
}

function AuctionCard({ a }) {
  return (
    <a className="auction-card" href={`/nft/${a.asset}`}>
      <span className="auction-pic">{a.image ? <Img src={a.image} alt="" loading="lazy" /> : <span className="thumb-blank">🍬</span>}</span>
      <span className="auction-info">
        <span className="auction-name">{a.name || short(a.asset)}</span>
        {a.collectionName && <span className="note small auction-col">{a.collectionName}</span>}
        <span className="auction-row">
          <strong>{usd(a.topUsd ?? a.startUsd)}</strong>
          <span className="note small">{a.topUsd != null ? `${a.bids} bid${a.bids === 1 ? '' : 's'}` : 'start'}</span>
        </span>
        <span className="note small">{a.status === 'ACTIVE' ? <Countdown at={a.endsAt} className="auction-time" /> : 'Finishing…'}</span>
      </span>
    </a>
  );
}

/** Live auctions (one collection's, or all of them), ending soonest first. Hidden when there are none. */
export function AuctionStrip({ collectionId = null, title = 'Live auctions', version = 0 }) {
  const me = useMe();
  const [data, setData] = useState(null);
  const [page, setPage] = useState(1);
  useEffect(() => {
    const qs = new URLSearchParams({ page: String(page), limit: '8', me: me.wallet || '' });
    if (collectionId) qs.set('c', collectionId);
    fetch(`/api/auctions?${qs}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then(setData)
      .catch(() => undefined);
  }, [collectionId, page, me.wallet, version]);
  if (!data) return collectionId ? null : <Loader small label="Loading auctions" />;
  if (!data.total) return null;
  return (
    <div className="card stack">
      <div className="row between wrap gap-s">
        <h3 className="section-title">{title}</h3>
        <span className="note small">{data.total.toLocaleString()} live</span>
      </div>
      <div className="auction-grid">
        {data.rows.map((a) => (
          <AuctionCard key={a.id} a={a} />
        ))}
      </div>
      {data.pages > 1 && (
        <div className="row gap-s pager-mini">
          <button type="button" className="btn ghost small-btn" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous">
            ‹
          </button>
          <span className="note small">
            {page} / {data.pages}
          </span>
          <button type="button" className="btn ghost small-btn" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)} aria-label="Next">
            ›
          </button>
        </div>
      )}
    </div>
  );
}

/** Wallet page: auctions you're running and auctions you're bidding in. */
export function MyAuctions({ auctions, bids }) {
  if (!auctions.length && !bids.length) return null;
  return (
    <>
      {auctions.length > 0 && (
        <>
          <h2 className="section-title">Your auctions ({auctions.length})</h2>
          <div className="auction-grid">
            {auctions.map((a) => (
              <AuctionCard key={a.id} a={a} />
            ))}
          </div>
        </>
      )}
      {bids.length > 0 && (
        <>
          <h2 className="section-title">Your bids ({bids.length})</h2>
          <div className="auction-grid">
            {bids.map((a) => (
              <div key={a.id} className="stack tight">
                <AuctionCard a={a} />
                <span className={`pill-s ${a.leading ? 'bid-lead' : 'bid-behind'}`}>{a.leading ? "You're winning" : 'Outbid: bid again'}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}
