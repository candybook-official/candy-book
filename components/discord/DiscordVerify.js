'use client';

import { useEffect, useState } from 'react';
import { short, useApi, useMe } from '../client';
import Loader from '../Loader';
import { SignInCard } from '../SignInGate';

// Opened from /verify (or the Verify button) in Discord: sign in with the wallet that holds the NFTs,
// link it to the Discord account and get the server's holder roles.
export default function DiscordVerify({ token }) {
  const me = useMe();
  const api = useApi();
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    fetch(`/api/discord/verify?t=${encodeURIComponent(token)}`, { cache: 'no-store' })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'This link is broken');
        setInfo(d);
      })
      .catch((e) => setError(e.message));
  }, [token]);

  async function link() {
    setBusy(true);
    setError('');
    try {
      setResult(await api('/api/discord/verify', { method: 'POST', body: { t: token } }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (error && !info) return <p className="error">{error}</p>;
  if (!info || !me.ready) return <Loader page />;

  if (result) {
    return (
      <div className="card stack">
        <p className="done-mark" aria-hidden="true">
          ✓
        </p>
        <p className="done-text center-text">Wallet {short(result.wallet)} is linked{info.discordName ? ` to ${info.discordName}` : ''}.</p>
        {result.state === 'lapsed' && <p className="note">Some of this server&apos;s roles are paused until its managers renew. You&apos;ll get them automatically then.</p>}
        {result.error && <p className="error">{result.error}</p>}
        {result.gave.length > 0 && <p className="ok-text">New roles: {result.gave.join(', ')}</p>}
        {result.kept.length > 0 && <p className="note">You already have: {result.kept.join(', ')}</p>}
        {result.removed.length > 0 && <p className="note">Removed (no longer held): {result.removed.join(', ')}</p>}
        {result.missing.length > 0 && (
          <div className="stack gap-s">
            <p className="note small">Not yet:</p>
            {result.missing.map((m, i) => (
              <p key={i} className="note small">
                <strong>{m.roleName}</strong> needs {m.min} {m.kind === 'nft' ? 'from' : ''} {m.label}
              </p>
            ))}
          </div>
        )}
        <p className="note small">You can close this page and go back to Discord. Roles update on their own as your holdings change.</p>
      </div>
    );
  }

  if (!me.authenticated) {
    return <SignInCard title={`Sign in to verify for ${info.guild}`} text="Sign in with the wallet that holds your NFTs. Nothing is charged and nothing leaves your wallet." />;
  }

  return (
    <div className="card stack">
      <p className="note">
        <strong>{info.guild}</strong> gives roles to holders{info.discordName ? `. Linking for Discord user ${info.discordName}.` : '.'}
      </p>
      {info.rules.length > 0 && (
        <ul className="discord-rule-list">
          {info.rules.map((r) => (
            <li key={r.id}>
              <strong>{r.roleName}</strong>
              <span className="note small">
                hold {r.min} {r.kind === 'nft' ? 'from' : ''} {r.label}
              </span>
            </li>
          ))}
        </ul>
      )}
      {info.linkedWallet && <p className="note small">Linked now: {short(info.linkedWallet)}. Linking again switches to the wallet you sign in with.</p>}
      {!me.authenticated ? (
        <>
          <p className="note">Sign in with the wallet that holds your NFTs. Nothing is charged and nothing leaves your wallet.</p>
          <button type="button" className="btn primary" onClick={me.login}>
            Sign in
          </button>
        </>
      ) : !me.wallet ? (
        <Loader small label="Getting your wallet" />
      ) : (
        <>
          <p className="note">
            Link <span className="mono">{short(me.wallet)}</span> and get your roles?
          </p>
          <button type="button" className="btn primary" onClick={link} disabled={busy}>
            {busy ? 'Checking your NFTs…' : 'Link wallet & get roles'}
          </button>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
