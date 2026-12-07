'use client';

import { useEffect, useRef, useState } from 'react';
import { usd } from './client';
import Pager from './Pager';
import ShieldIcon from './ShieldIcon';
import VerifiedIcon from './VerifiedIcon';
import Loader from './Loader';
import Img from './Img';

// Collection cards for the home page: featured drops first, then live, then ended.

function phaseLabel(c) {
  if (c.minted >= c.supply && c.supply > 0) return 'Sold out';
  if (c.phase === 'upcoming') return 'Upcoming';
  if (c.phase === 'live') return 'Live';
  if (c.phase === 'setup') return 'Setting up';
  return 'Ended';
}

export function CollectionCard({ c, href }) {
  const pct = c.supply ? Math.min(100, (c.minted / c.supply) * 100) : 0;
  const label = phaseLabel(c);
  const livePhase = c.phases?.find((p) => p.state === 'live');
  return (
    <a className="col-card" href={href ?? `/c/${c.slug}`}>
      <div className="col-card-img">
        {c.image ? <Img src={c.image} alt="" loading="lazy" /> : <span aria-hidden="true">🍬</span>}
        {c.featured && <span className="featured-chip">Featured</span>}
        {c.escrow && (
          <span className="protected-chip" title="Protected launch: the creator's mint money is held in escrow">
            <ShieldIcon size={16} />
          </span>
        )}
      </div>
      <div className="col-card-body">
        <div className="row between">
          <strong className="col-card-name">
            {c.name}
            {c.verified && <VerifiedIcon size={16} />}
          </strong>
          <span className={`status-chip ${label.toLowerCase().replace(' ', '-')}`}>{label}</span>
        </div>
        <p className="note small">
          {c.priceUsd ? usd(c.priceUsd) : 'Free'}
          {livePhase && c.phases.length > 1 ? ` · ${livePhase.name}` : ''} · {c.minted.toLocaleString()} / {c.supply.toLocaleString()} minted
        </p>
        <div className="bar">
          <span style={{ width: `${pct}%` }} />
        </div>
      </div>
    </a>
  );
}

/**
 * `perPage` fixes the page size (no size picker) and lists everything in one order, featured first:
 * the /collections page uses 20.
 */
export default function ExploreGrid({ perPage = null }) {
  const top = useRef(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(perPage ?? 24);
  useEffect(() => {
    let live = true;
    fetch(`/api/explore?page=${page}&limit=${limit}${perPage ? '&flat=1' : ''}`, { cache: 'no-store' })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Could not load collections');
        if (live) setData(d);
      })
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [page, limit, perPage]);
  if (error) return <p className="error">{error}</p>;
  if (!data) return <Loader label="Loading collections" />;
  const { featured, collections: rest } = data;
  if (!featured.length && !rest.length && page === 1) {
    return (
      <div className="card center muted">
        <p className="note">No collections yet. Be the first to launch one.</p>
        <a className="btn primary" href="/create">
          Launch a collection
        </a>
      </div>
    );
  }
  // Featured drops lead the first page, in the same grid (no half-empty row of their own).
  const shown = page === 1 ? [...featured, ...rest] : rest;
  return (
    <div className="stack" ref={top}>
      <div className="col-cards">
        {shown.map((c) => (
          <CollectionCard key={c.id} c={c} />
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
        onLimit={
          perPage
            ? undefined
            : (n) => {
                setLimit(n);
                setPage(1);
              }
        }
      />
    </div>
  );
}
