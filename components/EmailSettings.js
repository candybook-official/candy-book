'use client';

import { useEffect, useState } from 'react';
import { Modal, useApi } from './client';
import Loader from './Loader';

/*
 * Email notifications, opened from the bell: add an address (a 6-digit code confirms it), pick which
 * notifications also come by email, or stop them all.
 */
export default function EmailSettings({ onClose }) {
  const api = useApi();
  const [s, setS] = useState(null);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [sure, setSure] = useState(false); // "Remove" asks once more before it forgets the address

  useEffect(() => {
    api('/api/me/email')
      .then(setS)
      .catch((e) => setError(e.message));
  }, [api]);

  async function call(body, after) {
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      const d = await api('/api/me/email', { method: 'POST', body });
      setS(d);
      after?.(d);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const toggle = (kind) => {
    const kinds = s.kinds.filter((k) => (k.kind === kind ? !k.on : k.on)).map((k) => k.kind);
    setS({ ...s, kinds: s.kinds.map((k) => (k.kind === kind ? { ...k, on: !k.on } : k)) });
    call({ action: 'prefs', kinds }, () => setSaved(true));
  };

  const askCode = (e) => {
    e.preventDefault();
    if (email.trim()) call({ action: 'start', email }, () => (setCode(''), setChanging(false)));
  };

  let body = null;
  if (!s) body = error ? <p className="error">{error}</p> : <Loader small label="Loading" />;
  else if (!s.available) body = <p className="note small">Email notifications aren&apos;t available yet. The bell still shows everything.</p>;

  const codeStep = s?.available && s.pending && !changing;
  const addStep = s?.available && (changing || (!s.pending && !s.email));

  return (
    <Modal title="Email notifications" onClose={onClose}>
      <div className="stack">
        {body}
        {s?.available && (
          <>
            {s.email && !changing && (
              <div className="email-now">
                <span className="small">
                  Sending to <strong>{s.email}</strong>
                </span>
                <span className="row gap-xs">
                  <button type="button" className="btn ghost small-btn" disabled={busy || Boolean(s.pending)} onClick={() => (setChanging(true), setEmail(''))}>
                    Change
                  </button>
                  <button type="button" className="btn ghost small-btn" disabled={busy} onClick={() => (sure ? call({ action: 'remove' }, () => setSure(false)) : setSure(true))}>
                    {sure ? 'Yes, remove' : 'Remove'}
                  </button>
                </span>
              </div>
            )}

            {addStep && (
              <form className="stack" onSubmit={askCode}>
                <p className="note small">Get the important ones by email too: sales, offers, raffle wins and more. We send a code to check it&apos;s yours.</p>
                <label className="field">
                  <span className="label">Email address</span>
                  <input className="input" type="email" autoComplete="email" inputMode="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value.slice(0, 190))} />
                </label>
                <div className="row gap-xs wrap">
                  <button type="submit" className="btn primary" disabled={busy || !email.trim()}>
                    {busy ? 'Sending…' : 'Send code'}
                  </button>
                  {changing && (s.email || s.pending) && (
                    <button type="button" className="btn ghost" disabled={busy} onClick={() => setChanging(false)}>
                      Cancel
                    </button>
                  )}
                </div>
              </form>
            )}

            {codeStep && (
              <form
                className="stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (code.length === 6) call({ action: 'verify', code }, () => (setChanging(false), setCode('')));
                }}
              >
                <p className="note small">
                  We sent a 6-digit code to <strong className="break">{s.pending}</strong>. It works for 15 minutes.
                </p>
                <label className="field">
                  <span className="label">Code</span>
                  <input className="input code-input" inputMode="numeric" autoComplete="one-time-code" placeholder="000000" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
                </label>
                <div className="row gap-xs wrap">
                  <button type="submit" className="btn primary" disabled={busy || code.length !== 6}>
                    {busy ? 'Checking…' : 'Confirm'}
                  </button>
                  <button type="button" className="btn ghost" disabled={busy} onClick={() => call({ action: 'start', email: s.pending })}>
                    Send again
                  </button>
                  <button type="button" className="btn ghost" disabled={busy} onClick={() => (setEmail(''), setChanging(true))}>
                    Use another address
                  </button>
                </div>
              </form>
            )}

            {s.email && !s.pending && !changing && (
              <div className="stack tight">
                <span className="label">Email me when</span>
                {s.kinds.map((k) => (
                  <label key={k.kind} className="check-row">
                    <input type="checkbox" checked={k.on} disabled={busy} onChange={() => toggle(k.kind)} />
                    <span className="small">{k.label}</span>
                  </label>
                ))}
                <p className="note small">At most 25 emails a day. Every email has a link to stop them.</p>
              </div>
            )}
            {error && <p className="error">{error}</p>}
            {saved && !error && <p className="note small">Saved.</p>}
          </>
        )}
      </div>
    </Modal>
  );
}
