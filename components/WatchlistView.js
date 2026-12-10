'use client';

import { useEffect, useRef, useState } from 'react';
import Pager from './Pager';
import Loader from './Loader';
import Img from './Img';
import VerifiedIcon from './VerifiedIcon';
import { useApi, useMe, usd } from './client';
import { AlertButton } from './Growth';

/**
 * Your watchlist: starred collections with their floor, listings and the newest ones for sale.
 * Shown on the wallet page, next to "Your NFTs" (embedded: no card of its own; onCount gets the total).
 */
export default function WatchlistView({ embedded = false, onCount = null }) {
  const me = useMe();
  const api = useApi();
  const top = useRef(null);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(12);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!me.authenticated) return;
    let live = true;
    api(`/api/watchlist?page=${page}&limit=${limit}`)
      .then((d) => {
        if (!live) return;
        setData(d);
        onCount?.(d.total);
        setError('');
        if (d.pages < page) setPage(d.pages);
      })
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.authenticated, api, page, limit, tick]);

  const box = embedded ? 'stack watch-empty' : 'card stack watch-empty';

  if (!me.ready) return <Loader label="Loading" />;
  if (!me.authenticated) {
    return (
      <div className={box}>
        <p>Sign in to keep a watchlist: star collections and see their floor and newest listings here.</p>
        <button type="button" className="btn primary fit" onClick={me.login}>
          Sign in
        </button>
      </div>
    );
  }
  if (error && !data) return <p className="error">{error}</p>;
  if (!data) return <Loader label="Loading your watchlist" />;
  if (!data.total) {
    return (
      <div className={box}>
        <p className={embedded ? 'note' : undefined}>Nothing here yet. Open a collection and press ☆ Watch to keep an eye on it.</p>
        <a className="btn primary fit" href="/">
          Explore collections
        </a>
      </div>
    );
  }

  const remove = async (id) => {
    await api('/api/watchlist', { method: 'POST', body: { collectionId: id, watch: false } }).catch(() => undefined);
    setTick((t) => t + 1);
  };

  return (
    <div className="stack" ref={top}>
      <div className="watch-grid">
        {data.items.map((c) => (
          <article key={c.id} className="watch-card">
            <div className="watch-top">
              <a className="watch-cover" href={`/c/${c.slug}`} aria-label={c.name}>
                {c.image ? <Img src={c.image} alt="" loading="lazy" /> : <span aria-hidden="true">🍬</span>}
              </a>
              <div className="watch-title">
                <a className="watch-name" href={`/c/${c.slug}`}>
                  {c.name}
                  {c.verified && <VerifiedIcon size={15} />}
                </a>
                <span className="note small">
                  {c.minting ? `Minting · ${c.minted.toLocaleString()} / ${c.supply?.toLocaleString() ?? '?'}` : c.external ? 'Third-party collection' : c.status === 'LIVE' ? 'Live' : 'Mint ended'}
                </span>
              </div>
              <button type="button" className="watch-remove" onClick={() => remove(c.id)} aria-label={`Remove ${c.name} from your watchlist`} title="Remove from watchlist">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z" />
                </svg>
              </button>
            </div>
            <div className="watch-stats">
              <div>
                <span className="note small">Floor</span>
                <strong>{c.floorUsd != null ? usd(c.floorUsd) : '—'}</strong>
              </div>
              <div>
                <span className="note small">{c.minting ? 'Mint price' : 'Listed'}</span>
                <strong>{c.minting ? (c.mintUsd ? usd(c.mintUsd) : 'Free') : c.listed.toLocaleString()}</strong>
              </div>
              <div>
                <span className="note small">New today</span>
                <strong>{c.newToday.toLocaleString()}</strong>
              </div>
            </div>
            <div className="row wrap gap-s">
              <AlertButton c={c} label="Price alerts" />
            </div>
            {c.newest.length > 0 ? (
              <div className="watch-newest">
                {c.newest.map((l) => (
                  <a key={l.id} className="watch-nft" href={`/nft/${l.asset}`} title={`${l.name} · ${usd(l.usd)}`}>
                    {l.image ? <Img src={l.image} alt={l.name || ''} loading="lazy" /> : <span aria-hidden="true">🍬</span>}
                    <span>{usd(l.usd)}</span>
                  </a>
                ))}
              </div>
            ) : (
              <p className="note small watch-none">Nothing listed right now.</p>
            )}
          </article>
        ))}
      </div>
      <Pager
        page={data.page}
        pages={data.pages}
        onPage={(p) => {
          setPage(p);
          top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }}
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
