'use client';

import { useEffect, useState } from 'react';
import { useApi, useMe } from './client';
import Pager, { usePagedList } from './Pager';
import Loader from './Loader';
import Img from './Img';
import WatchlistView from './WatchlistView';

// Wallet page: the signed-in wallet's NFTs from verified collections (Candybook launches and third-party ones,
// read from the chain), and next to it the watchlist (starred collections). "Your NFTs" opens first;
// /wallet?view=watchlist opens the watchlist.

export default function MyNfts() {
  const me = useMe();
  const api = useApi();
  const [view, setView] = useState('nfts');
  const [nfts, setNfts] = useState(null);
  const [watching, setWatching] = useState(null); // how many collections are on the watchlist
  const [error, setError] = useState('');
  const pager = usePagedList(nfts, 24);

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    if (sp.get('view') === 'watchlist' || window.location.hash === '#watchlist') setView('watchlist');
  }, []);

  useEffect(() => {
    if (!me.authenticated || !me.wallet) return;
    api('/api/my-nfts')
      .then((d) => setNfts(d.nfts))
      .catch((e) => setError(e.message));
    api('/api/watchlist?page=1&limit=1')
      .then((d) => setWatching(d.total))
      .catch(() => undefined);
  }, [api, me.authenticated, me.wallet]);

  const show = (v) => {
    setView(v);
    const url = new URL(window.location.href);
    if (v === 'watchlist') url.searchParams.set('view', 'watchlist');
    else url.searchParams.delete('view');
    url.hash = '';
    window.history.replaceState(null, '', url);
  };

  if (!me.authenticated) return null;
  const tab = (v, label, n) => (
    <button type="button" role="tab" id={`tab-${v}`} aria-selected={view === v} aria-controls={`panel-${v}`} className={`nft-tab ${view === v ? 'on' : ''}`} onClick={() => show(v)}>
      {label}
      {n ? <span className="nft-tab-n">{n.toLocaleString()}</span> : null}
    </button>
  );

  return (
    <section className={`card stack ${view === 'nfts' ? 'fit-card' : 'nft-block-wide'}`} id="watchlist">
      <div className="nft-tabs" role="tablist" aria-label="Your NFTs and watchlist">
        {tab('nfts', 'Your NFTs', nfts?.length)}
        {tab('watchlist', '☆ Watchlist', watching)}
      </div>
      {view === 'watchlist' ? (
        <div role="tabpanel" id="panel-watchlist" aria-labelledby="tab-watchlist" className="stack">
          <WatchlistView embedded onCount={setWatching} />
        </div>
      ) : (
        <div role="tabpanel" id="panel-nfts" aria-labelledby="tab-nfts" className="stack">
          {error ? (
            <p className="error">{error}</p>
          ) : !nfts ? (
            <Loader small label="Loading your NFTs" />
          ) : !nfts.length ? (
            <p className="note">No NFTs from verified collections in this wallet yet.</p>
          ) : (
            <>
              <p className="note small">Open an NFT to list it on the marketplace. NFTs from other collections can be listed too.</p>
              <div className="thumbs fill">
                {pager.rows.map((n) => (
                  <a key={n.id} className="thumb" href={`/nft/${n.id}`} title={n.collectionName ? `${n.collectionName}${n.thirdParty ? ' (third-party)' : ''}` : undefined}>
                    {n.image ? <Img src={n.image} alt={n.name} loading="lazy" /> : <span className="thumb-blank">🍬</span>}
                    <figcaption>{n.name}</figcaption>
                  </a>
                ))}
              </div>
              <Pager page={pager.page} pages={pager.pages} onPage={pager.setPage} limit={pager.limit} onLimit={pager.setLimit} total={pager.total} />
            </>
          )}
        </div>
      )}
    </section>
  );
}
