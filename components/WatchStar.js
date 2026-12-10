'use client';

import { useEffect, useState } from 'react';
import { useApi, useMe } from './client';

/** Star a collection to keep it on your watchlist (signing in first if needed). */
export default function WatchStar({ collectionId }) {
  const me = useMe();
  const api = useApi();
  const [on, setOn] = useState(null); // null: not known yet
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!me.authenticated || !collectionId) return;
    api(`/api/watchlist?c=${encodeURIComponent(collectionId)}`)
      .then((d) => setOn(Boolean(d.watched)))
      .catch(() => undefined);
  }, [me.authenticated, collectionId, api]);

  async function toggle() {
    if (!me.authenticated) return me.login();
    setBusy(true);
    const next = !on;
    setOn(next);
    try {
      const d = await api('/api/watchlist', { method: 'POST', body: { collectionId, watch: next } });
      setOn(Boolean(d.watched));
    } catch {
      setOn(!next);
    } finally {
      setBusy(false);
    }
  }

  const watching = Boolean(on);
  return (
    <button
      type="button"
      className={`pill-s watch-star${watching ? ' on' : ''}`}
      onClick={toggle}
      disabled={busy}
      aria-pressed={watching}
      title={watching ? 'On your watchlist. Click to remove it.' : 'Add to your watchlist'}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill={watching ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z" />
      </svg>
      {watching ? 'Watching' : 'Watch'}
    </button>
  );
}
