'use client';

import { useEffect, useRef, useState } from 'react';
import Pager from './Pager';
import Loader from './Loader';
import Img from './Img';
import VerifiedIcon from './VerifiedIcon';
import { Countdown } from './raffles/Countdown';
import { RemindButton } from './Growth';
import { useApi, useMe, usd } from './client';

const when = (at) =>
  new Date(at).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Upcoming mints: collections whose mint hasn't started yet, soonest first, each with Remind me. */
export default function UpcomingView() {
  const me = useMe();
  const api = useApi();
  const top = useRef(null);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(24);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    // Signed in, the token goes along so the list knows which reminders are yours.
    api(`/api/upcoming?page=${page}&limit=${limit}`)
      .then((d) => {
        if (!live) return;
        setData(d);
        if (d.pages < page) setPage(d.pages);
      })
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [api, page, limit, me.authenticated]);

  if (error && !data) return <p className="error">{error}</p>;
  if (!data) return <Loader label="Loading upcoming mints" />;
  if (!data.total) {
    return (
      <div className="card stack watch-empty">
        <p>No mints are scheduled right now. See what&apos;s minting today, or launch your own.</p>
        <div className="row wrap gap-s">
          <a className="btn primary" href="/collections">
            Explore collections
          </a>
          <a className="btn ghost" href="/create">
            Launch a collection
          </a>
        </div>
      </div>
    );
  }
  return (
    <div className="stack" ref={top}>
      <div className="upcoming-grid">
        {data.items.map((c) => (
          <article key={c.id} className="upcoming-card">
            <a className="upcoming-img" href={`/c/${c.slug}`} aria-label={c.name}>
              {c.image ? <Img src={c.image} alt="" loading="lazy" /> : <span aria-hidden="true">🍬</span>}
              <span className="upcoming-in">
                in <Countdown to={c.startsAt} />
              </span>
            </a>
            <div className="upcoming-body">
              <a className="watch-name" href={`/c/${c.slug}`}>
                {c.name}
                {c.verified && <VerifiedIcon size={15} />}
              </a>
              <p className="note small">
                {when(c.startsAt)}
                {c.nextPhase ? ` · ${c.nextPhase}` : ''}
              </p>
              <p className="note small">
                {c.pricing === 'curve' ? `From ${usd(c.curveStartUsd ?? c.priceUsd)}` : c.priceUsd ? usd(c.priceUsd) : 'Free'} · {Number(c.supply).toLocaleString()} NFTs
              </p>
              <RemindButton collectionId={c.id} initial={c.reminder ?? null} className="btn ghost small-btn remind-btn" />
            </div>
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
