'use client';

import { useEffect, useState } from 'react';
import Loader from './Loader';
import { short, useApi, usd } from './client';

const BOARDS = [
  ['collectors', 'Collectors'],
  ['traders', 'Traders'],
  ['creators', 'Creators'],
  ['points', 'Points'],
];
const PERIODS = [
  ['week', 'This week'],
  ['month', '30 days'],
  ['all', 'All time'],
];

function Who({ r }) {
  return (
    <a className="lb-who" href={`/u/${r.wallet}`}>
      {r.avatar ? <img src={r.avatar} alt="" referrerPolicy="no-referrer" /> : <span className="lb-dot" aria-hidden="true" />}
      <span>{r.handle ? `@${r.handle}` : short(r.wallet)}</span>
    </a>
  );
}

const medal = (p) => (p === 1 ? '🥇' : p === 2 ? '🥈' : p === 3 ? '🥉' : p);

/** Leaderboards: collectors, traders and creators by period, and the points season. */
export default function LeaderboardView() {
  const api = useApi();
  const [board, setBoard] = useState('collectors');
  const [period, setPeriod] = useState('week');
  const [season, setSeason] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setData(null);
    const qs = board === 'points' ? `board=points${season ? `&season=${season}` : ''}` : `board=${board}&period=${period}`;
    api(`/api/leaderboard?${qs}`)
      .then((d) => live && (setData(d), setError('')))
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [api, board, period, season]);

  return (
    <div className="stack">
      <div className="row between wrap gap-s">
        <div className="row wrap gap-xs" role="tablist" aria-label="Leaderboard">
          {BOARDS.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={board === k} className={`btn small-btn ${board === k ? 'primary' : 'ghost'}`} onClick={() => setBoard(k)}>
              {label}
            </button>
          ))}
        </div>
        {board === 'points'
          ? data?.seasons?.length > 1 && (
              <select className="input sort-select" value={season || data.season?.id || ''} onChange={(e) => setSeason(e.target.value)} aria-label="Season">
                {data.seasons.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )
          : (
            <select className="input sort-select" value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="Period">
              {PERIODS.map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          )}
      </div>
      {error ? (
        <p className="error">{error}</p>
      ) : !data ? (
        <Loader label="Loading" />
      ) : board === 'points' ? (
        <Points d={data} />
      ) : !data.rows.length ? (
        <p className="note">Nobody here yet for this period.</p>
      ) : (
        <div className="card lb-table">
          <div className="lb-row lb-head">
            <span>#</span>
            <span>Wallet</span>
            <span>{board === 'creators' ? 'Mint + sales' : board === 'traders' ? 'Traded' : 'Spent'}</span>
            <span className="lb-extra">{board === 'creators' ? 'Mints · sales' : board === 'traders' ? 'Buys · sells' : 'Minted · bought'}</span>
          </div>
          {data.rows.map((r) => (
            <div key={r.wallet} className="lb-row">
              <span className="lb-place">{medal(r.place)}</span>
              <Who r={r} />
              <strong>{usd(r.score)}</strong>
              <span className="lb-extra note small">
                {board === 'creators' ? `${r.mints} · ${r.sales}` : board === 'traders' ? `${r.buys} · ${r.sells}` : `${r.mints} · ${r.buys}`}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Points({ d }) {
  if (!d.season) {
    return (
      <div className="card stack">
        <p>No points season has started yet. Points count your mints, buys, sales and raffle tickets during a season, and the top players get $CANDYBOOK rewards.</p>
      </div>
    );
  }
  const when = (x) => new Date(x).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return (
    <div className="stack">
      <div className="card stack points-head">
        <div className="row between wrap gap-s">
          <strong className="section-title">{d.season.name}</strong>
          <span className={`pill-s${d.season.live ? ' live-pill' : ''}`}>
            {d.season.live ? 'Live' : 'Ended'} · {when(d.season.startsAt)} – {when(d.season.endsAt)}
          </span>
        </div>
        {d.season.rewards && <p className="note">🎁 {d.season.rewards}</p>}
        <ul className="note small points-rules">
          {d.rules.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
        {d.me && (
          <p className="points-me">
            You: <strong>{d.me.points.toLocaleString()} points</strong>
            {d.me.place ? ` · #${d.me.place} of ${d.players.toLocaleString()}` : ' · not ranked yet'}
          </p>
        )}
      </div>
      {!d.rows.length ? (
        <p className="note">No points yet this season.</p>
      ) : (
        <div className="card lb-table">
          <div className="lb-row lb-head">
            <span>#</span>
            <span>Wallet</span>
            <span>Points</span>
            <span className="lb-extra">Mints · buys · sells</span>
          </div>
          {d.rows.map((r) => (
            <div key={r.wallet} className={`lb-row${d.me?.wallet === r.wallet ? ' me' : ''}`}>
              <span className="lb-place">{medal(r.place)}</span>
              <Who r={r} />
              <strong>{r.points.toLocaleString()}</strong>
              <span className="lb-extra note small">
                {r.mints} · {r.buys} · {r.sells}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
