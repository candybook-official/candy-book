'use client';

import { useEffect, useState } from 'react';
import { Modal, refreshMe, useApi, useMe } from './client';
import Loader from './Loader';
import VerifiedIcon from './VerifiedIcon';
import XProfile from './XProfile';

// Wallet page: verify your profile with X (post a one-time code, paste the link), like collection
// verification. Verified creators show as "by @handle" on their collections and get a public profile.

export default function ProfileVerify() {
  const me = useMe();
  const api = useApi();
  const [p, setP] = useState(null);
  const [handle, setHandle] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    if (!me.authenticated || !me.wallet) return;
    api('/api/profile')
      .then(setP)
      .catch((e) => setError(e.message));
  }, [api, me.authenticated, me.wallet]);
  if (!me.authenticated) return null;
  if (!p) return error ? <p className="error">{error}</p> : <Loader small label="Loading your profile" />;

  async function send(body) {
    setBusy(body.action);
    setError('');
    try {
      setP(await api('/api/profile', { method: 'POST', body }));
      if (body.action === 'check') setUrl('');
      if (body.action === 'unlink') setConfirm(false);
      if (body.action === 'check' || body.action === 'unlink') refreshMe(); // the header shows the new name
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }

  const profileUrl = `/u/${p.wallet}`;
  if (p.verified) {
    const x = p.x ?? { handle: p.handle, name: p.name };
    return (
      <section className="card stack verify-card">
        <XProfile x={x} size={88}>
          <div className="row wrap gap-s verify-actions">
            <a className="btn ghost small-btn" href={profileUrl}>
              View your profile
            </a>
            <button type="button" className="btn ghost small-btn danger" onClick={() => setConfirm(true)}>
              Unlink X
            </button>
          </div>
        </XProfile>
        <p className="note small">Your collections show &quot;by @{p.handle}&quot;, and anyone can open your profile to see what you&apos;ve launched.</p>
        {error && !confirm && <p className="error">{error}</p>}
        {confirm && (
          <Modal title="Unlink your X account?" onClose={() => busy !== 'unlink' && setConfirm(false)}>
            <div className="stack">
              <p>
                Your profile stops showing @{p.handle} and the verified badge, and your collections go back to showing your wallet address.
              </p>
              <p className="note">To get it back you&apos;ll have to verify again: get a new code and post it from your X account.</p>
              {error && <p className="error">{error}</p>}
              <div className="row">
                <button type="button" className="btn ghost grow" disabled={busy === 'unlink'} onClick={() => setConfirm(false)}>
                  Keep it linked
                </button>
                <button type="button" className="btn primary grow" disabled={busy === 'unlink'} onClick={() => send({ action: 'unlink' })}>
                  {busy === 'unlink' ? 'Unlinking…' : 'Yes, unlink'}
                </button>
              </div>
            </div>
          </Modal>
        )}
      </section>
    );
  }

  const site = typeof window !== 'undefined' ? window.location.origin : '';
  const text = p.pending ? `Verifying my Candybook profile ✅ ${p.pending.code}\n${site}${profileUrl}` : '';
  return (
    <section className="card stack verify-card">
      <div className="row between wrap gap-s">
        <h2 className="section-title row gap-s">
          <VerifiedIcon size={22} /> Verify your profile
        </h2>
        <a className="btn ghost small-btn" href={profileUrl}>
          View your profile
        </a>
      </div>
      <p className="note">Link your X account so buyers know who&apos;s behind your collections. Your @handle shows on everything you launch.</p>
      {!p.pending ? (
        <form
          className="tight-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (handle.trim()) send({ action: 'start', handle: handle.trim() });
          }}
        >
          <input className="input grow" value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="@yourname" aria-label="Your X username" />
          <button type="submit" className="btn primary" disabled={busy === 'start' || !handle.trim()}>
            {busy === 'start' ? 'Getting your code…' : 'Get my code'}
          </button>
        </form>
      ) : (
        <>
          <p className="note small">1. Post this from @{p.pending.handle} (it must include the code):</p>
          <div className="summary verify-text">{text}</div>
          <div className="row gap-s wrap">
            <button
              type="button"
              className="btn ghost small-btn"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(text);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                } catch {
                  // clipboard blocked: they can select the text
                }
              }}
            >
              {copied ? 'Copied!' : 'Copy'}
            </button>
            <a className="btn ghost small-btn" href={`https://x.com/intent/post?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer">
              Post on X
            </a>
          </div>
          <p className="note small">2. Paste the link to your post:</p>
          <form
            className="tight-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (url.trim()) send({ action: 'check', url: url.trim() });
            }}
          >
            <input className="input grow" value={url} onChange={(e) => setUrl(e.target.value)} placeholder={`https://x.com/${p.pending.handle}/status/…`} aria-label="Link to your post" />
            <button type="submit" className="btn primary" disabled={busy === 'check' || !url.trim()}>
              {busy === 'check' ? 'Checking…' : 'Verify'}
            </button>
          </form>
          <form
            className="tight-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (handle.trim()) send({ action: 'start', handle: handle.trim() });
            }}
          >
            <input className="input grow" value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="Wrong account? Enter another @username" aria-label="Use another X username" />
            <button type="submit" className="btn ghost small-btn" disabled={busy === 'start' || !handle.trim()}>
              Switch
            </button>
          </form>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}
