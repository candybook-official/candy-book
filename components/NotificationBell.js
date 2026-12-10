'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi, useMe } from './client';
import Img from './Img';
import EmailSettings from './EmailSettings';

/*
 * The bell in the header (signed in only): sales, offers on your NFTs, accepted offers, raffle wins and
 * finished mints. Checks every minute and whenever the tab comes back into view. The panel opens under
 * the bell (a sheet across the screen on phones).
 */

const POLL_MS = 60_000;

function ago(at) {
  const s = Math.max(0, (Date.now() - new Date(at).getTime()) / 1000);
  if (!Number.isFinite(s)) return '';
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d ago`;
  return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

const ICON = { sold: '💸', offer: '🤝', accepted: '🎉', won: '🏆', minted: '🍬', bid: '🔨', outbid: '⚡', auction: '🔨' };

export default function NotificationBell() {
  const me = useMe();
  const api = useApi();
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(false);
  const [emails, setEmails] = useState(false);
  const box = useRef(null);

  const load = useCallback(() => {
    api('/api/notifications')
      .then(setData)
      .catch(() => undefined);
  }, [api]);

  useEffect(() => {
    if (!me.authenticated) return undefined;
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), POLL_MS);
    const onShow = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', onShow);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [me.authenticated, load]);

  // Close on a click outside or Escape.
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => box.current && !box.current.contains(e.target) && setOpen(false);
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!me.authenticated) return null;
  const unread = data?.unread ?? 0;
  const read = (ids) =>
    api('/api/notifications', { method: 'POST', body: ids ? { ids } : {} })
      .then(setData)
      .catch(() => undefined);

  return (
    <div className="notif" ref={box}>
      <button
        type="button"
        className={`notif-btn${open ? ' on' : ''}`}
        onClick={() => {
          setOpen((o) => !o);
          if (!open) load();
        }}
        aria-label={unread ? `Notifications, ${unread} new` : 'Notifications'}
        aria-expanded={open}
        title="Notifications"
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 8a6 6 0 1 1 12 0c0 7 3 8.5 3 8.5H3S6 15 6 8" />
          <path d="M10 20a2.2 2.2 0 0 0 4 0" />
        </svg>
        {unread > 0 && <span className="notif-badge">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="notif-panel" role="dialog" aria-label="Notifications">
          <div className="notif-head">
            <strong>Notifications</strong>
            {unread > 0 && (
              <button type="button" className="link-btn small" onClick={() => read(null)}>
                Mark all read
              </button>
            )}
          </div>
          {!data ? (
            <p className="note small notif-empty">Loading…</p>
          ) : data.items.length === 0 ? (
            <p className="note small notif-empty">Nothing yet. Sales, offers on your NFTs, accepted offers, raffle wins and finished mints show up here.</p>
          ) : (
            <ul className="notif-list">
              {data.items.map((n) => (
                <li key={n.id}>
                  <a
                    className={`notif-item${n.read ? '' : ' unread'}`}
                    href={n.url || '#'}
                    onClick={(e) => {
                      if (!n.read) read([n.id]);
                      if (!n.url) e.preventDefault();
                      setOpen(false);
                    }}
                  >
                    <span className="notif-pic" aria-hidden="true">
                      {n.image ? <Img src={n.image} alt="" /> : <span>{ICON[n.kind] ?? '🍬'}</span>}
                    </span>
                    <span className="notif-text">
                      <span className="notif-title">{n.title}</span>
                      {n.body && <span className="notif-body">{n.body}</span>}
                      <span className="notif-time">{ago(n.at)}</span>
                    </span>
                    {!n.read && <span className="notif-dot" aria-label="New" />}
                  </a>
                </li>
              ))}
            </ul>
          )}
          <div className="notif-foot">
            <button type="button" className="link-btn small" onClick={() => (setOpen(false), setEmails(true))}>
              ✉️ Email notifications
            </button>
          </div>
        </div>
      )}
      {emails && <EmailSettings onClose={() => setEmails(false)} />}
    </div>
  );
}
