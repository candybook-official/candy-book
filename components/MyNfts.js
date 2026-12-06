'use client';

import { useEffect, useState } from 'react';
import { useApi, useMe } from './client';
import Pager, { usePagedList } from './Pager';
import Loader from './Loader';
import Img from './Img';

// The signed-in wallet's NFTs from verified collections: Candybook launches and third-party ones (read from the chain).
// Each opens its NFT page, where it can be listed on the marketplace.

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
    </section>
  );
}
