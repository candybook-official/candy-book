'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useApi, useMe, short } from '../client';
import Img from '../Img';
import Loader from '../Loader';
import { useDaoHref } from './DaoContext';

const when = (d) => (d ? new Date(d).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '');

export default function DaoMe() {
  const api = useApi();
  const href = useDaoHref();
  const { ready, authenticated, login, wallet } = useMe();
  const [me, setMe] = useState(null);
  const [error, setError] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState({ ok: '', err: '' });

  const load = useCallback(
    () =>
      api('/api/dao/me')
        .then((d) => {
          setMe(d);
          setError('');
        })
        .catch((e) => setError(e.message)),
    [api]
  );
  useEffect(() => {
    if (wallet) load();
  }, [wallet, load]);

  async function delegate(target) {
    setBusy(true);
    setNote({ ok: '', err: '' });
    try {
      await api('/api/dao/me', { method: 'POST', body: { delegate: target } });
      setNote({ ok: target ? `Your votes now go to ${short(target)} for every vote that opens from now on.` : 'You vote for yourself again.', err: '' });
      setTo('');
      await load();
    } catch (e) {
      setNote({ ok: '', err: e.message });
    } finally {
      setBusy(false);
    }
  }

  if (!ready) return <Loader page />;
  if (!authenticated)
    return (
      <div className="card center dao-gate">
        <h1 className="page-title flush">My DAO</h1>
        <p className="note">Sign in to see your voting power, your NFTs and your votes.</p>
        <button type="button" className="btn primary" onClick={login}>
          Sign in
        </button>
      </div>
    );
  if (error) return <p className="error">{error}</p>;
  if (!me) return <Loader page label="Checking your NFTs" />;

  const total = me.power + me.receivedPower;
  return (
    <div className="dao-me">
      <h1 className="page-title">My DAO</h1>
      <section className="dao-me-top">
        <div className="card dao-power-card">
          <span className="dao-kicker">Your voting power</span>
          <div className="dao-huge">{total.toLocaleString()}</div>
          <p className="note small">
            {me.power.toLocaleString()} from your {me.nfts.length} NFT{me.nfts.length === 1 ? '' : 's'}
            {me.receivedPower ? ` + ${me.receivedPower.toLocaleString()} from ${me.delegators} wallet${me.delegators === 1 ? '' : 's'} delegating to you` : ''}
          </p>
          {me.delegate && <p className="dao-warn small">You delegate your votes to {short(me.delegate)}, so they vote for you.</p>}
          <p className="note small">Power is counted again when each vote opens.</p>
        </div>

        <div className="card stack">
          <h2 className="dao-h2">Delegate</h2>
          <p className="note small">Can&rsquo;t follow every vote? Hand your votes to a holder you trust. You can take them back at any time; it counts from the next vote that opens.</p>
          {me.delegate ? (
            <div className="row between">
              <span>
                Delegating to <strong className="mono">{short(me.delegate)}</strong>
              </span>
              <button type="button" className="btn ghost" disabled={busy} onClick={() => delegate('')}>
                Vote myself
              </button>
            </div>
          ) : (
            <form
              className="row gap-s"
              onSubmit={(e) => {
                e.preventDefault();
                delegate(to.trim());
              }}
            >
              <input className="input mono" placeholder="Wallet address" value={to} onChange={(e) => setTo(e.target.value)} />
              <button type="submit" className="btn primary" disabled={busy || to.trim().length < 32}>
                Delegate
              </button>
            </form>
          )}
          {note.ok && <p className="ok-text small">{note.ok}</p>}
          {note.err && <p className="error small">{note.err}</p>}
        </div>
      </section>

      {me.perks.length > 0 && (
        <section className="dao-section">
          <h2 className="dao-h2">Holder perks 🎁</h2>
          <div className="dao-perks">
            {me.perks.map((p, i) => (
              <div key={i} className="card dao-perk">
                <strong>{p.title}</strong>
                {p.note && <p className="note small">{p.note}</p>}
                {p.url && (
                  <a className="link-btn small" href={p.url} target="_blank" rel="noopener noreferrer">
                    Open →
                  </a>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="dao-section">
        <h2 className="dao-h2">
          Your NFTs <span className="dao-count">{me.nfts.length}</span>
        </h2>
        {me.nfts.length === 0 ? (
          <p className="note">No NFTs from the DAO collection in this wallet.</p>
        ) : (
          <div className="dao-nfts">
            {me.nfts.map((n) => (
              <div key={n.id} className="dao-nft">
                <div className="dao-nft-img">
                  {n.image ? <Img src={n.image} alt={n.name} loading="lazy" /> : <span className="dao-nft-blank">?</span>}
                  <span className={`dao-weight w${n.weight}`}>×{n.weight}</span>
                </div>
                <div className="dao-nft-meta">
                  <span className="dao-nft-name">{n.name}</span>
                  <span className="note small">
                    {n.rank ? `Rank #${n.rank}` : 'Unranked'}
                    {n.listed ? ' · listed' : ''}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="dao-section">
        <h2 className="dao-h2">Your votes</h2>
        {me.votes.length === 0 ? (
          <p className="note">
            You haven&rsquo;t voted yet. <Link href={href('/')}>See the open votes</Link>.
          </p>
        ) : (
          <ul className="dao-list card">
            {me.votes.map((v) => (
              <li key={v.proposalId}>
                <Link href={href(`/p/${v.proposalId}`)} className="dao-list-title">
                  #{v.proposalId} {v.title}
                </Link>
                <span className="note small">
                  {v.choice} · {v.power.toLocaleString()} {v.power === 1 ? 'vote' : 'votes'} · {when(v.at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
