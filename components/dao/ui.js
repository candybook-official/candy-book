'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { short, symbol } from '../client';
import { useDaoHref } from './DaoContext';

export const PHASE = {
  pending: { cls: 'review', label: 'In review' },
  rejected: { cls: 'closed', label: 'Not approved' },
  active: { cls: 'voting', label: 'Voting' },
  passed: { cls: 'passed', label: 'Passed' },
  failed: { cls: 'closed', label: 'Did not pass' },
  'no-quorum': { cls: 'closed', label: 'No quorum' },
  cancelled: { cls: 'closed', label: 'Cancelled' },
  executed: { cls: 'passed', label: 'Done' },
};

export function PhaseChip({ phase }) {
  const p = PHASE[phase] ?? { cls: 'closed', label: phase };
  return (
    <span className={`dao-chip ${p.cls}`}>
      {phase === 'active' && <span className="dao-pulse" aria-hidden="true" />}
      {p.label}
    </span>
  );
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** "2d 4h left" / "closed 3 days ago", refreshed every 30 s. */
export function TimeLeft({ end, phase }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  if (!end) return null;
  const ms = new Date(end).getTime() - now;
  if (phase === 'active' && ms > 0) {
    const d = Math.floor(ms / 86_400_000);
    const h = Math.floor((ms % 86_400_000) / 3_600_000);
    const m = Math.max(1, Math.floor((ms % 3_600_000) / 60_000));
    return <span>{d ? `${d}d ${h}h left` : h ? `${h}h ${m}m left` : `${m}m left`}</span>;
  }
  const ago = -ms;
  const days = Math.floor(ago / 86_400_000);
  return <span>{days >= 1 ? `closed ${plural(days, 'day')} ago` : 'closed today'}</span>;
}

export const askText = (ask) => (ask ? `${Number(ask.amount).toLocaleString(undefined, { maximumFractionDigits: 4 })} ${ask.token === 'SOL' ? 'SOL' : `$${symbol}`}` : '');

/** Result bars for each option, the winner highlighted, Abstain shown apart. */
export function Results({ v, compact = false, mine = null }) {
  const t = v.tally;
  return (
    <div className={`dao-results${compact ? ' compact' : ''}`}>
      {t.options.map((o, i) => {
        const pct = t.voted ? Math.round((o.power / t.voted) * 1000) / 10 : 0;
        const win = t.winner === i && v.phase !== 'active';
        return (
          <div key={i} className={`dao-bar${win ? ' win' : ''}${o.abstain ? ' abstain' : ''}`}>
            <div className="dao-bar-head">
              <span className="dao-bar-label">
                {o.label}
                {mine === i && <span className="dao-mine">your vote</span>}
                {win && <span aria-label="winner"> ✓</span>}
              </span>
              <span className="dao-bar-num">
                {pct}% · {o.power.toLocaleString()} {o.power === 1 ? 'vote' : 'votes'}
              </span>
            </div>
            <div className="dao-bar-track">
              <div className={`dao-bar-fill c${i % 6}`} style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** How close the vote is to its quorum. */
export function Quorum({ t, pct }) {
  const p = t.quorumNeed ? Math.min(100, (t.voted / t.quorumNeed) * 100) : 0;
  return (
    <div className="dao-quorum">
      <div className="row between">
        <span className="note small">
          Quorum {pct}%: {t.voted.toLocaleString()} / {t.quorumNeed.toLocaleString()} votes
        </span>
        <span className={`note small ${t.quorumMet ? 'ok-text' : ''}`}>{t.quorumMet ? 'Reached ✓' : `${Math.round(p)}%`}</span>
      </div>
      <div className="dao-bar-track thin">
        <div className={`dao-bar-fill ${t.quorumMet ? 'c1' : 'c3'}`} style={{ width: `${p}%` }} />
      </div>
    </div>
  );
}

/** A proposal in a list. */
export function ProposalCard({ v }) {
  const href = useDaoHref();
  return (
    <Link href={href(`/p/${v.id}`)} className={`dao-card dao-prop ${v.phase}`}>
      <div className="row between wrap gap-s">
        <span className="note small">
          #{v.id} · by {short(v.author)}
        </span>
        <PhaseChip phase={v.phase} />
      </div>
      <h3 className="dao-prop-title">{v.title}</h3>
      {v.excerpt && <p className="note small dao-excerpt">{v.excerpt}</p>}
      {v.ask && <span className="dao-ask-pill">Treasury request: {askText(v.ask)}</span>}
      {v.phase !== 'pending' && v.phase !== 'rejected' && <Results v={v} compact />}
      <div className="row between wrap gap-s note small">
        <span>
          {plural(v.tally.voters, 'voter')} · {v.tally.voted.toLocaleString()} votes
        </span>
        {v.phase === 'pending' ? <span>Waiting for review</span> : v.phase === 'rejected' ? <span>{v.reviewNote || 'Not approved'}</span> : <TimeLeft end={v.endAt} phase={v.phase} />}
      </div>
    </Link>
  );
}

/** Proposal text: paragraphs, line breaks and clickable https links (no HTML). */
export function Prose({ text }) {
  const paras = String(text || '').split(/\n{2,}/);
  return (
    <div className="dao-prose">
      {paras.map((p, i) => (
        <p key={i}>
          {p.split('\n').map((line, j) => (
            <span key={j}>
              {j > 0 && <br />}
              {line.split(/(https:\/\/[^\s<>()]+)/g).map((part, k) =>
                /^https:\/\//.test(part) ? (
                  <a key={k} href={part} target="_blank" rel="noopener noreferrer nofollow">
                    {part}
                  </a>
                ) : (
                  part
                )
              )}
            </span>
          ))}
        </p>
      ))}
    </div>
  );
}
