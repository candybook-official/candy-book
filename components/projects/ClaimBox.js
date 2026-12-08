'use client';

import { useCallback, useEffect, useState } from 'react';
import { short, useApi, useMe, useMessageSigner } from '../client';
import Loader from '../Loader';

// Claim a listed project: sign a free message with the collection's update authority or a verified creator wallet.
export default function ClaimBox({ slug, onClaimed }) {
  const me = useMe();
  const api = useApi();
  const sign = useMessageSigner(me.wallet);
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const load = useCallback(
    () =>
      api(`/api/projects/claim?slug=${encodeURIComponent(slug)}`)
        .then(setInfo)
        .catch((e) => setError(e.message)),
    [api, slug]
  );
  useEffect(() => {
    if (me.authenticated && me.wallet) load();
  }, [load, me.authenticated, me.wallet]);

  async function claim() {
    setBusy(true);
    setError('');
    try {
      const fresh = await api(`/api/projects/claim?slug=${encodeURIComponent(slug)}`);
      const signature = await sign(fresh.message);
      const r = await api('/api/projects/claim', { method: 'POST', body: { slug, issued: fresh.issued, signature } });
      setDone(true);
      onClaimed?.(r.project);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (!me.ready) return <Loader small />;
  if (!me.authenticated) {
    return (
      <div className="stack gap-s">
        <p className="note">Sign in with the collection&apos;s update authority or a verified creator wallet to claim it.</p>
        <button type="button" className="btn primary" onClick={me.login}>
          Sign in
        </button>
      </div>
    );
  }
  if (error && !info) return <p className="error">{error}</p>;
  if (!info) return <Loader small label="Checking the collection" />;
  if (done || info.youOwn) {
    return (
      <div className="stack gap-s">
        <p className="ok-text">You manage this project.</p>
        <a className="btn primary" href={`/dashboard/${info.project.id}`}>
          Edit the page
        </a>
      </div>
    );
  }
  const list = [...info.canClaim.authorities.map((w) => [w, 'update authority']), ...info.canClaim.creators.map((w) => [w, 'verified creator'])];
  return (
    <div className="stack gap-s">
      <p className="note small">Wallets that can claim it:</p>
      {list.length ? (
        <ul className="claim-list">
          {list.map(([w, role]) => (
            <li key={w} className={w === me.wallet ? 'me' : ''}>
              <span className="mono">{short(w)}</span> <span className="note small">{role}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="note small">We couldn&apos;t read an update authority or verified creator for this collection.</p>
      )}
      {info.project.claimed && <p className="note small">Already claimed. Signing with an eligible wallet moves it to your account.</p>}
      {info.eligible ? (
        <button type="button" className="btn primary" onClick={claim} disabled={busy}>
          {busy ? 'Waiting for your signature…' : 'Sign to claim (free)'}
        </button>
      ) : (
        <p className="note">
          You&apos;re signed in with <span className="mono">{short(me.wallet)}</span>, which isn&apos;t one of them. Sign in with one of the wallets above to claim.
        </p>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
