'use client';

import NameHint from '../NameHint';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useApi, useMe, symbol } from '../client';
import Loader from '../Loader';
import { useDaoHref } from './DaoContext';

const DAYS = [1, 2, 3, 5, 7, 14];

export default function DaoNew() {
  const api = useApi();
  const href = useDaoHref();
  const router = useRouter();
  const { ready, authenticated, login, wallet } = useMe();
  const [me, setMe] = useState(null);
  const [ov, setOv] = useState(null);
  const [f, setF] = useState({ title: '', body: '', kind: 'basic', options: ['', ''], days: 3, ask: false, amount: '', token: 'SOL', to: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k, val) => setF((x) => ({ ...x, [k]: val }));

  useEffect(() => {
    api('/api/dao')
      .then(setOv)
      .catch(() => setOv({ ready: false }));
  }, [api]);
  useEffect(() => {
    if (!wallet) return;
    api('/api/dao/me')
      .then(setMe)
      .catch((e) => setError(e.message));
  }, [api, wallet]);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const body = {
        title: f.title,
        body: f.body,
        kind: f.kind,
        options: f.kind === 'choice' ? f.options : undefined,
        durationHours: f.days * 24,
        ask: f.ask ? { amount: Number(f.amount), token: f.token, to: f.to.trim() } : null,
      };
      const r = await api('/api/dao/proposals', { method: 'POST', body });
      router.push(href(`/p/${r.id}`));
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  if (!ready || !ov) return <Loader page />;
  if (!ov.ready)
    return (
      <div className="card center">
        <p className="note">The DAO opens soon.</p>
      </div>
    );
  if (!authenticated)
    return (
      <div className="card center dao-gate">
        <h1 className="page-title flush">Make a proposal</h1>
        <p className="note">Sign in with the wallet that holds your {ov.collection.name} NFTs.</p>
        <button type="button" className="btn primary" onClick={login}>
          Sign in
        </button>
      </div>
    );
  if (!me) return error ? <p className="error">{error}</p> : <Loader page label="Checking your NFTs" />;
  if (!me.canPropose)
    return (
      <div className="card center dao-gate">
        <h1 className="page-title flush">Make a proposal</h1>
        <p className="note">
          You need at least {me.proposeMin} {ov.collection.name} NFT{me.proposeMin === 1 ? '' : 's'} in this wallet to make a proposal. You have {me.nfts.length}.
        </p>
        <div className="row wrap gap-s">
          {ov.collection.slug && (
            <a className="btn primary" href={`${(process.env.NEXT_PUBLIC_SITE_URL || '').replace(/\/+$/, '')}/c/${ov.collection.slug}`}>
              Get an NFT
            </a>
          )}
          <Link href={href('/')} className="btn ghost">
            Back to the votes
          </Link>
        </div>
      </div>
    );

  const opts = f.options;
  return (
    <form className="dao-new" onSubmit={submit}>
      <Link href={href('/')} className="link-btn small">
        ← All votes
      </Link>
      <h1 className="page-title">Make a proposal</h1>
      <p className="note">
        Be clear about what should happen and why.{' '}
        {ov.review ? 'The team checks every proposal for spam before voting opens; it doesn’t judge whether it’s a good idea, holders do.' : 'Voting opens as soon as you post.'}
      </p>

      <div className="card stack">
        <label className="field">
          <span className="label">Title</span>
          <input className="input" maxLength={120} value={f.title} onChange={(e) => set('title', e.target.value)} placeholder="Fund a holder meetup in Dubai" required />
          <span className="note small">{f.title.length}/120</span>
        </label>
        <label className="field">
          <span className="label">Proposal</span>
          <textarea
            className="input area"
            rows={10}
            maxLength={8000}
            value={f.body}
            onChange={(e) => set('body', e.target.value)}
            placeholder={'What should happen?\n\nWhy is it good for holders?\n\nWho does it, and by when?'}
            required
          />
          <span className="note small">{f.body.length}/8000 · Links starting with https:// become clickable.</span>
        </label>
      </div>

      <div className="card stack">
        <span className="label">Type of vote</span>
        <div className="dao-seg" role="radiogroup">
          {[
            ['basic', 'Yes / no', 'For, Against, Abstain'],
            ['choice', 'Multiple choice', '2 to 6 options, plus Abstain'],
          ].map(([k, label, hint]) => (
            <button key={k} type="button" role="radio" aria-checked={f.kind === k} className={`dao-seg-btn${f.kind === k ? ' on' : ''}`} onClick={() => set('kind', k)}>
              <strong>{label}</strong>
              <span className="note small">{hint}</span>
            </button>
          ))}
        </div>
        {f.kind === 'choice' && (
          <div className="stack">
            {opts.map((o, i) => (
              <div key={i} className="row gap-s">
                <input
                  className="input"
                  maxLength={60}
                  value={o}
                  placeholder={`Option ${i + 1}`}
                  onChange={(e) => set('options', opts.map((x, j) => (j === i ? e.target.value : x)))}
                />
                {opts.length > 2 && (
                  <button type="button" className="link-btn small" onClick={() => set('options', opts.filter((_, j) => j !== i))} aria-label={`Remove option ${i + 1}`}>
                    Remove
                  </button>
                )}
              </div>
            ))}
            {opts.length < 6 && (
              <button type="button" className="btn ghost" onClick={() => set('options', [...opts, ''])}>
                + Add option
              </button>
            )}
            <p className="note small">Abstain is added for you.</p>
          </div>
        )}
      </div>

      <div className="card stack">
        <span className="label">Voting time</span>
        <div className="dao-days">
          {DAYS.map((d) => (
            <button key={d} type="button" className={`dao-day${f.days === d ? ' on' : ''}`} onClick={() => set('days', d)} aria-pressed={f.days === d}>
              {d} day{d === 1 ? '' : 's'}
            </button>
          ))}
        </div>
      </div>

      <div className="card stack">
        <label className="row gap-s dao-check">
          <input type="checkbox" checked={f.ask} onChange={(e) => set('ask', e.target.checked)} />
          <span>
            <strong>Ask the treasury for a payment</strong>
            <span className="note small"> · paid from the multisig if the vote passes</span>
          </span>
        </label>
        {f.ask && (
          <div className="grid2">
            <label className="field">
              <span className="label">Amount</span>
              <div className="row gap-s">
                <input className="input" type="number" min="0" step="any" value={f.amount} onChange={(e) => set('amount', e.target.value)} placeholder="0" />
                <select className="input select" value={f.token} onChange={(e) => set('token', e.target.value)}>
                  <option value="SOL">SOL</option>
                  <option value="TOKEN">${symbol}</option>
                </select>
              </div>
            </label>
            <label className="field">
              <span className="label">Pay to wallet</span>
              <input className="input mono" value={f.to} onChange={(e) => set('to', e.target.value)} placeholder="Wallet address or .sol name" />
              <NameHint value={f.to} />
            </label>
          </div>
        )}
      </div>

      {error && <p className="error">{error}</p>}
      <div className="row between">
        <span className="note small">Posting as {me.wallet.slice(0, 4)}…{me.wallet.slice(-4)}</span>
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? 'Posting…' : ov.review ? 'Send for review' : 'Post & open voting'}
        </button>
      </div>
    </form>
  );
}
