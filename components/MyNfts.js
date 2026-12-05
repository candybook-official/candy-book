'use client';

import { useEffect, useState } from 'react';
import { useApi, useMe } from './client';
import Pager, { usePagedList } from './Pager';
import Loader from './Loader';
import Img from './Img';

// The signed-in wallet's NFTs from Candybook collections (read from the chain).

export default function MyNfts() {
  const me = useMe();
  const api = useApi();
  const [nfts, setNfts] = useState(null);
  const [error, setError] = useState('');
  const pager = usePagedList(nfts, 24);
  useEffect(() => {
    if (!me.authenticated || !me.wallet) return;
    api('/api/my-nfts')
      .then((d) => setNfts(d.nfts))
      .catch((e) => setError(e.message));
  }, [api, me.authenticated, me.wallet]);
  if (!me.authenticated) return null;
  return (
    <section className="card stack fit-card">
      <h2 className="section-title">Your NFTs{nfts?.length ? ` (${nfts.length})` : ''}</h2>
      {error ? (
        <p className="error">{error}</p>
      ) : !nfts ? (
        <Loader small label="Loading your NFTs" />
      ) : !nfts.length ? (
        <p className="note">No Candybook NFTs in this wallet yet.</p>
      ) : (
        <>
        <div className="thumbs fill">
          {pager.rows.map((n) => (
            <a key={n.id} className="thumb" href={`/nft/${n.id}`} title={n.collectionName}>
              {n.image ? <Img src={n.image} alt={n.name} loading="lazy" /> : <span className="thumb-blank">🍬</span>}
              <figcaption>{n.name}</figcaption>
            </a>
          ))}
        </div>
        <Pager page={pager.page} pages={pager.pages} onPage={pager.setPage} limit={pager.limit} onLimit={pager.setLimit} total={pager.total} />
        </>
      )}
    </section>
  );
}
