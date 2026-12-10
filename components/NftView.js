'use client';

import { useCallback, useEffect, useState } from 'react';
import { short, solscanAccount, useMe } from './client';
import Loader from './Loader';
import { LoadError } from './ErrorScreen';
import Img from './Img';
import VerifiedIcon from './VerifiedIcon';
import { NftMarket } from './Market';

// One NFT: art, name, traits, owner and collection, and its marketplace (listing, offers, sales).

export default function NftView({ address }) {
  const [nft, setNft] = useState(null);
  const [error, setError] = useState('');
  const [market, setMarket] = useState(null);
  const me = useMe();
  const loadMarket = useCallback(() => {
    fetch(`/api/market/nft/${encodeURIComponent(address)}?me=${me.wallet || ''}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => !d.error && setMarket(d))
      .catch(() => undefined);
  }, [address, me.wallet]);
  useEffect(() => {
    loadMarket();
  }, [loadMarket]);
  useEffect(() => {
    let tries = 0;
    let timer;
    const load = () =>
      fetch(`/api/nft/${encodeURIComponent(address)}`, { cache: 'no-store' })
        .then(async (r) => {
          const d = await r.json();
          if (!r.ok) throw new Error(d.error || 'Not found');
          setNft(d.nft);
          setError('');
        })
        .catch((e) => {
          // A fresh mint can take a few seconds to show up.
          if (++tries < 5) timer = setTimeout(load, 2500);
          else setError(e.message);
        });
    load();
    return () => clearTimeout(timer);
  }, [address]);

  if (error) return <LoadError error={error} what="NFT" />;
  if (!nft) return <Loader page label="Loading this NFT" />;
  // Third-party NFTs: the collection page may only exist once the marketplace has seen the collection.
  const slug = nft.slug ?? market?.slug ?? null;
  const collectionName = nft.collectionName || market?.collectionName || '';
  return (
    <div className="nft-view">
      <div className="nft-art">{nft.image ? <Img src={nft.image} alt={nft.name} /> : <span aria-hidden="true">🍬</span>}</div>
      <div className="stack">
        {slug && (
          <span className="row wrap gap-s">
            <a className="pill-s fit" href={`/c/${slug}`}>
              {collectionName}
              {market?.verified && <VerifiedIcon size={15} />}
            </a>
            {market?.external && (
              <span className="pill-s fit" title="This collection wasn't launched on Candybook">
                Third-party
              </span>
            )}
          </span>
        )}
        <h1 className="page-title flush">{nft.name}</h1>
        {nft.description && <p className="desc">{nft.description}</p>}
        {market?.poolSale ? (
          <p className="note small">Held by the collection&apos;s pool</p>
        ) : (
        <p className="note small">
          {market?.listing ? 'Listed by' : 'Owned by'}{' '}
          <a className="mono" href={solscanAccount(market?.owner ?? nft.owner)} target="_blank" rel="noopener noreferrer">
            {market?.mine ? 'you' : short(market?.owner ?? nft.owner)}
          </a>
        </p>
        )}
        <NftMarket address={address} name={nft.name} m={market} onChanged={loadMarket} />
        {market && !market.tradable && market.reason && <p className="note small">{market.reason}</p>}
        {nft.attributes.length > 0 && (
          <div className="traits">
            {nft.attributes.map((a, i) => (
              <div key={`${a.trait_type}-${i}`} className="trait">
                <span className="label">{a.trait_type}</span>
                <strong>{String(a.value)}</strong>
              </div>
            ))}
          </div>
        )}
        <a className="icon-link" href={solscanAccount(nft.id)} target="_blank" rel="noopener noreferrer" aria-label="View on Solscan" title="View on Solscan">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
        </a>
      </div>
    </div>
  );
}
