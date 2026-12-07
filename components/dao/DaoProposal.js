'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useApi, useMe, useMessageSigner, short, solscanAccount, solscanTx, WalletCancelled } from '../client';
import Loader from '../Loader';
import CopyButton from '../CopyButton';
import { useDaoHref } from './DaoContext';
import { PhaseChip, Prose, Quorum, Results, TimeLeft, askText } from './ui';

const when = (d) => (d ? new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

export default function DaoProposal({ id }) {
  const api = useApi();
  const href = useDaoHref();
  const { wallet, authenticated, login, isAdmin } = useMe();
  const sign = useMessageSigner(wallet);
  const [v, setV] = useState(null);
  const [error, setError] = useState('');
  const [pick, setPick] = useState(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState({ ok: '', err: '' });
  const [comment, setComment] = useState('');
  const [openVote, setOpenVote] = useState(null);

  const load = useCallback(
    () =>
      api(`/api/dao/proposals/${id}`)
        .then((d) => {
          setV(d);
          setError('');
        })
        .catch((e) => setError(e.message)),
    [api, id]
  );
  useEffect(() => {
    load();
  }, [load, wallet]);

  // While voting is open, refresh the results every 20 s.
  useEffect(() => {
    if (v?.phase !== 'active') return undefined;
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, [v?.phase, load]);

  useEffect(() => {
    if (v?.me?.choice != null && pick == null) setPick(v.me.choice);
  }, [v?.me?.choice, pick]);

  async function vote() {
    if (pick == null) return;
    setBusy('vote');
    setMsg({ ok: '', err: '' });
    try {
      const { message } = await api(`/api/dao/proposals/${id}/vote?choice=${pick}`);
      const signature = await sign(message);
      const r = await api(`/api/dao/proposals/${id}/vote`, { method: 'POST', body: { choice: pick, message, signature } });
      setMsg({ ok: `Vote counted: ${r.power.toLocaleString()} ${r.power === 1 ? 'vote' : 'votes'} for “${v.tally.options[pick].label}”.`, err: '' });
      await load();
    } catch (e) {
      setMsg({ ok: '', err: e instanceof WalletCancelled ? 'You cancelled the signature. Your vote wasn’t sent.' : e.message });
    } finally {
      setBusy('');
    }
  }

  async function postComment(e) {
    e.preventDefault();
    setBusy('comment');
    try {
      await api(`/api/dao/proposals/${id}/comments`, { method: 'POST', body: { body: comment } });
      setComment('');
      await load();
    } catch (err) {
      setMsg({ ok: '', err: err.message });
    } finally {
      setBusy('');
    }
  }

  async function hide(c) {
    try {
      await api('/api/admin/dao', { method: 'POST', body: { action: 'hide_comment', id: c.id, hidden: !c.hidden } });
      await load();
    } catch (err) {
      setMsg({ ok: '', err: err.message });
    }
  }

  if (error && !v)
    return (
      <div className="card center">
        <p className="error">{error}</p>
        <Link href={href('/')} className="btn ghost">
          ← All votes
        </Link>
      </div>
    );
  if (!v) return <Loader page label="Loading the proposal" />;

  const t = v.tally;
  const active = v.phase === 'active';
  const shareText = `${active ? 'Vote now' : 'Results'}: “${v.title}” on the Candybook DAO 🍬🗳️`;
  const shareUrl = typeof window !== 'undefined' ? window.location.href.split('#')[0] : '';
  const xShare = `https://x.com/intent/post?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(shareUrl)}`;

  return (
    <div className="dao-proposal">
      <Link href={href('/')} className="link-btn small">
        ← All votes
      </Link>
      <div className="dao-prop-layout">
        <article className="dao-prop-main">
          <div className="row wrap gap-s">
            <PhaseChip phase={v.phase} />
            <span className="note small">
              #{v.id} · {v.kind === 'choice' ? 'Multiple choice' : 'Yes / no'} · by{' '}
              <a href={solscanAccount(v.author)} target="_blank" rel="noopener noreferrer">
                {short(v.author)}
              </a>
            </span>
          </div>
          <h1 className="dao-prop-h1">{v.title}</h1>
          {v.phase === 'rejected' && v.reviewNote && <p className="card muted note small">Review note: {v.reviewNote}</p>}
          {v.phase === 'pending' && <p className="card muted note small">This proposal is waiting for review. Only you{isAdmin ? ' and admins' : ''} can see it until voting opens.</p>}

          {v.ask && (
            <div className="dao-ask">
              <span className="dao-kicker">Treasury request</span>
              <div className="dao-big">{askText(v.ask)}</div>
              <span className="note small">
                to{' '}
                <a href={solscanAccount(v.ask.to)} target="_blank" rel="noopener noreferrer">
                  {short(v.ask.to)}
                </a>{' '}
                <CopyButton text={v.ask.to} label="Copy wallet" />
              </span>
              {v.executedTx && (
                <a className="link-btn small" href={solscanTx(v.executedTx)} target="_blank" rel="noopener noreferrer">
                  Paid ✓ View the payment
                </a>
              )}
            </div>
          )}

          <div className="card">
            <Prose text={v.body} />
          </div>

        </article>

        <aside className="dao-prop-side">
          <div className="card dao-vote-card">
            <div className="row between">
              <h2 className="dao-h2">{active ? 'Cast your vote' : 'Results'}</h2>
              {v.endAt && (
                <span className="note small">
                  <TimeLeft end={v.endAt} phase={v.phase} />
                </span>
              )}
            </div>

            {active && (
              <>
                {!authenticated ? (
                  <button type="button" className="btn primary wide" onClick={login}>
                    Sign in to vote
                  </button>
                ) : v.me?.delegate ? (
                  <p className="note small">You had delegated your votes to {short(v.me.delegate)} when this vote opened, so they vote for you.</p>
                ) : !v.me?.power ? (
                  <p className="note small">This wallet held no NFTs from the DAO collection when voting opened, so it can&rsquo;t vote on this one.</p>
                ) : (
                  <div className="stack">
                    <p className="note small">
                      Your power: <strong>{v.me.power.toLocaleString()}</strong> {v.me.power === 1 ? 'vote' : 'votes'}
                      {v.me.power > v.me.ownPower ? ` (${(v.me.power - v.me.ownPower).toLocaleString()} delegated to you)` : ''}
                    </p>
                    <div className="dao-options" role="radiogroup" aria-label="Your vote">
                      {t.options.map((o, i) => (
                        <button
                          key={i}
                          type="button"
                          role="radio"
                          aria-checked={pick === i}
                          className={`dao-option c${i % 6}${pick === i ? ' on' : ''}${o.abstain ? ' abstain' : ''}`}
                          onClick={() => setPick(i)}
                        >
                          <span className="dao-radio" aria-hidden="true" />
                          {o.label}
                        </button>
                      ))}
                    </div>
                    <button type="button" className="btn primary wide" disabled={pick == null || busy === 'vote' || pick === v.me.choice} onClick={vote}>
                      {busy === 'vote' ? 'Sign in your wallet…' : v.me.choice != null ? (pick === v.me.choice ? 'Voted ✓' : 'Change my vote') : 'Sign & vote'}
                    </button>
                    <p className="note small">Free: you sign a message, no transaction.</p>
                  </div>
                )}
              </>
            )}
            {msg.ok && <p className="ok-text small">{msg.ok}</p>}
            {msg.err && <p className="error small">{msg.err}</p>}

            {v.phase !== 'pending' && v.phase !== 'rejected' && (
              <>
                <Results v={v} mine={v.me?.choice ?? null} />
                <Quorum t={t} pct={v.quorumPct} />
                <p className="note small">
                  {t.voters.toLocaleString()} {t.voters === 1 ? 'voter' : 'voters'} · {t.total.toLocaleString()} votes in the snapshot
                </p>
              </>
            )}
            {v.phase !== 'pending' && v.phase !== 'rejected' && (
              <a className="btn ghost wide" href={xShare} target="_blank" rel="noopener noreferrer">
                Share on 𝕏
              </a>
            )}
          </div>

          <div className="card dao-facts">
            <dl>
              <dt>Opened</dt>
              <dd>{v.startAt ? when(v.startAt) : 'Not yet'}</dd>
              <dt>{active ? 'Closes' : 'Closed'}</dt>
              <dd>{v.endAt ? when(v.endAt) : `${Math.round(v.durationHours / 24)} days after it opens`}</dd>
              <dt>Quorum</dt>
              <dd>{v.quorumPct}% of snapshot votes</dd>
            </dl>
          </div>

          {v.votes.length > 0 && (
            <div className="card">
              <h2 className="dao-h2">Votes</h2>
              <p className="note small">Each vote is a signed message anyone can check against the wallet.</p>
              <ul className="dao-voters">
                {v.votes.map((x) => (
                  <li key={x.wallet}>
                    <button type="button" className="dao-voter" onClick={() => setOpenVote(openVote === x.wallet ? null : x.wallet)} aria-expanded={openVote === x.wallet}>
                      <span className="mono">{short(x.wallet)}</span>
                      <span className="dao-voter-choice">{t.options[x.choice]?.label}</span>
                      <span className="note small">{x.power.toLocaleString()}</span>
                    </button>
                    {openVote === x.wallet && (
                      <div className="dao-proof">
                        <pre>{x.message}</pre>
                        <div className="row between">
                          <span className="note small mono wrap-text">sig {x.signature.slice(0, 20)}…</span>
                          <CopyButton text={`${x.message}\n\nSignature (base58): ${x.signature}`} label="Copy proof" />
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
        <section className="dao-section dao-prop-comments">
          <h2 className="dao-h2">
            Comments <span className="dao-count">{v.comments.length}</span>
          </h2>
          {v.comments.length === 0 && <p className="note small">No comments yet.</p>}
          <ul className="dao-comments">
            {v.comments.map((c) => (
              <li key={c.id} className={`dao-comment${c.hidden ? ' hidden' : ''}`}>
                <div className="row between">
                  <span className="note small">
                    <strong>{short(c.wallet)}</strong>
                    {c.wallet === v.author && <span className="dao-mine">author</span>} · {when(c.at)}
                  </span>
                  {isAdmin && (
                    <button type="button" className="link-btn small" onClick={() => hide(c)}>
                      {c.hidden ? 'Show' : 'Hide'}
                    </button>
                  )}
                </div>
                <p className="dao-comment-body">{c.body}</p>
              </li>
            ))}
          </ul>
          {['active', 'passed', 'failed', 'no-quorum', 'executed', 'cancelled'].includes(v.phase) &&
            (authenticated ? (
              <form className="stack dao-comment-form" onSubmit={postComment}>
                <textarea
                  className="input area"
                  rows={3}
                  maxLength={1000}
                  placeholder="Add to the discussion (holders only)"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                />
                <div className="row between">
                  <span className="note small">{comment.length}/1000</span>
                  <button type="submit" className="btn ghost" disabled={busy === 'comment' || comment.trim().length < 2}>
                    {busy === 'comment' ? 'Posting…' : 'Comment'}
                  </button>
                </div>
              </form>
            ) : (
              <button type="button" className="btn ghost" onClick={login}>
                Sign in to comment
              </button>
            ))}
        </section>
      </div>
    </div>
  );
}
