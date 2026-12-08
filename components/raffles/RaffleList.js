'use client';

import { useEffect, useRef, useState } from 'react';
import { short, useApi, useMe, usd } from '../client';
import Pager from '../Pager';
import Loader from '../Loader';
import Img from '../Img';
import { Countdown } from './Countdown';

// The /raffles page: live and ended raffles for everyone, plus "Created" and "My tickets" when signed in.

const TABS = [
  { id: 'live', label: 'Live' },
  { id: 'ended', label: 'Ended' },
  { id: 'tickets', label: 'My tickets', auth: true },
  { id: 'mine', label: 'Created', auth: true },
];
const KINDS = [
  { id: '', label: 'All prizes' },
  { id: 'nft', label: 'NFTs' },
  { id: 'sol', label: 'SOL' },
  { id: 'token', label: 'Tokens' },
];
const SORTS = [
  { id: 'ending', label: 'Ending soon' },
  { id: 'new', label: 'Newest' },
  { id: 'popular', label: 'Most tickets sold' },
  { id: 'price', label: 'Lowest ticket price' },
];

const PHASE = {
  live: 'Live',
  drawing: 'Drawing',
  drawn: 'Drawn',
  refund: 'Refunding',
  unsold: 'No tickets sold',
  cancelled: 'Cancelled',
  pending: 'Starting',
  failed: 'Not started',
};

export function RaffleCard({ r }) {
  const pct = r.maxTickets ? Math.min(100, (r.sold / r.maxTickets) * 100) : 0;
  return (
    <a className="col-card raffle-card" href={`/raffles/${r.id}`}>
      <div className="col-card-img">
        {r.image ? <Img src={r.image} alt="" loading="lazy" /> : <span aria-hidden="true">{r.prizeKind === 'sol' ? '◎' : '🎟️'}</span>}
        <span className={`raffle-kind ${r.prizeKind}`}>{r.prizeKind === 'nft' ? 'NFT' : r.prizeKind === 'sol' ? 'SOL' : 'Token'}</span>
        {r.gated && (
          <span className="raffle-gate" title={`Holders of ${r.gateName || 'a collection'} only`}>
            Holders
          </span>
        )}
      </div>
      <div className="col-card-body">
        <div className="row between">
          <strong className="col-card-name raffle-title">{r.title}</strong>
          <span className={`status-chip ${r.phase === 'live' ? 'live' : r.phase === 'drawing' ? 'upcoming' : ''}`}>{PHASE[r.phase] ?? r.phase}</span>
        </div>
        <p className="note small raffle-prize">{r.prize}</p>
        <div className="raffle-meta">
          <span>
            <span className="note small block">Ticket</span>
            <strong>{usd(r.ticketUsd)}</strong>
          </span>
          <span>
            <span className="note small block">Sold</span>
            <strong>
              {r.sold.toLocaleString()} / {r.maxTickets.toLocaleString()}
            </strong>
          </span>
          <span>
            <span className="note small block">{r.phase === 'live' ? 'Ends in' : 'Winners'}</span>
            <strong>{r.phase === 'live' ? <Countdown to={r.endsAt} /> : r.winners}</strong>
          </span>
        </div>
        <div className="bar">
          <span style={{ width: `${pct}%` }} />
        </div>
        <p className="note small">by {short(r.creator)}</p>
      </div>
    </a>
  );
}

export default function RaffleList() {
  const me = useMe();
  const api = useApi();
  const top = useRef(null);
  const [tab, setTab] = useState('live');
  const [kind, setKind] = useState('');
  const [sort, setSort] = useState('ending');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    setData(null);
    setError('');
    const url = `/api/raffles?tab=${tab}&kind=${kind}&sort=${sort}&page=${page}`;
    const load = tab === 'mine' || tab === 'tickets' ? api(url) : fetch(url, { cache: 'no-store' }).then(async (r) => {
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Could not load raffles');
      return d;
    });
    load.then((d) => live && setData(d)).catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [api, tab, kind, sort, page]);

  const pick = (fn) => (v) => {
    fn(v);
    setPage(1);
  };
  const tabs = TABS.filter((t) => !t.auth || me.authenticated);

  return (
    <div className="stack" ref={top}>
      <div className="row between wrap gap-s">
        <div className="raffle-tabs" role="tablist">
          {tabs.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={`raffle-tab${tab === t.id ? ' on' : ''}`} onClick={() => pick(setTab)(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="row gap-s wrap">
          <select className="input sort-select" value={kind} onChange={(e) => pick(setKind)(e.target.value)} aria-label="Prize type">
            {KINDS.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </select>
          {tab === 'live' && (
            <select className="input sort-select" value={sort} onChange={(e) => pick(setSort)(e.target.value)} aria-label="Sort">
              {SORTS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
      {error ? (
        <p className="error">{error}</p>
      ) : !data ? (
        <Loader label="Loading raffles" />
      ) : !data.raffles.length ? (
        <div className="card center stack">
          <p className="note">
            {tab === 'live'
              ? 'No raffles running right now. Start one: put up an NFT, SOL or tokens and sell tickets.'
              : tab === 'tickets'
                ? "You haven't entered a raffle yet."
                : tab === 'mine'
                  ? "You haven't started a raffle yet."
                  : 'No ended raffles yet.'}
          </p>
          {(tab === 'live' || tab === 'mine') && (
            <a className="btn primary" href="/raffles/new" data-umami-event="raffle-start-click">
              Start a raffle
            </a>
          )}
        </div>
      ) : (
        <>
          <div className="col-cards">
            {data.raffles.map((r) => (
              <RaffleCard key={r.id} r={r} />
            ))}
          </div>
          <Pager
            page={data.page}
            pages={data.pages}
            onPage={(p) => {
              setPage(p);
              top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
          />
        </>
      )}
    </div>
  );
}
