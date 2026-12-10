'use client';

import { useEffect, useState } from 'react';
import { short, solscanAccount } from './client';
import Pager from './Pager';
import Loader from './Loader';
import { LoadError } from './ErrorScreen';
import Mark from './Mark';
import VerifiedIcon from './VerifiedIcon';
import { CollectionCard } from './ExploreGrid';
import XProfile from './XProfile';

// A creator's public profile: their verified X account (picture, name, follower counts) and every
// collection they launched.

export default function ProfileView({ wallet }) {
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(12);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    fetch(`/api/u/${encodeURIComponent(wallet)}?page=${page}&limit=${limit}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => live && (d.error ? setError(d.error) : setData(d)))
      .catch(() => live && setError("Couldn't load this profile. Try again."));
    return () => {
      live = false;
    };
  }, [wallet, page, limit]);
  if (error) return <LoadError error={error} what="profile" />;
  if (!data) return <Loader page label="Loading profile" />;
  const title = data.verified ? data.name || `@${data.handle}` : short(wallet);
  return (
    <div className="stack">
      {data.verified && data.x ? (
        <section className="card">
          <XProfile x={data.x} size={120} heading="h1">
            <div className="row wrap gap-s">
              <a className="pill-s mono" href={solscanAccount(wallet)} target="_blank" rel="noopener noreferrer">
                {short(wallet)}
              </a>
              <span className="pill-s">
                {data.stats.collections} collection{data.stats.collections === 1 ? '' : 's'} · {data.stats.minted.toLocaleString()} minted
              </span>
            </div>
          </XProfile>
        </section>
      ) : (
      <section className="card profile-head">
        <span className="profile-mark" aria-hidden="true">
          <Mark width={84} />
        </span>
        <div className="stack tight">
          <h1 className="page-title flush profile-name">
            {title}
            {data.verified && <VerifiedIcon size={26} title="Verified: this wallet proved it runs this X account" />}
          </h1>
          <div className="row wrap gap-s">
            {data.verified && (
              <a className="pill-s" href={`https://x.com/${data.handle}`} target="_blank" rel="noopener noreferrer">
                @{data.handle}
              </a>
            )}
            <a className="pill-s mono" href={solscanAccount(wallet)} target="_blank" rel="noopener noreferrer">
              {short(wallet)}
            </a>
            <span className="pill-s">
              {data.stats.collections} collection{data.stats.collections === 1 ? '' : 's'} · {data.stats.minted.toLocaleString()} minted
            </span>
          </div>
          {!data.verified && <p className="note small">This creator hasn&apos;t verified an X account yet.</p>}
        </div>
      </section>
      )}
      <section className="stack">
        <h2 className="section-title">Launched collections</h2>
        {data.collections.length ? (
          <>
            <div className="col-cards">
              {data.collections.map((c) => (
                <CollectionCard key={c.slug} c={c} />
              ))}
            </div>
            <Pager page={data.page} pages={data.pages} onPage={setPage} limit={limit} onLimit={(n) => (setLimit(n), setPage(1))} total={data.total} />
          </>
        ) : (
          <p className="note">No collections launched yet.</p>
        )}
      </section>
    </div>
  );
}
