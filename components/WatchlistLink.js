'use client';

import { useMe } from './client';

/** "★ Your watchlist" next to a page title, for signed-in visitors. */
export default function WatchlistLink() {
  const me = useMe();
  if (!me.authenticated) return null;
  return (
    <a className="pill-s watch-star" href="/wallet?view=watchlist">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z" />
      </svg>
      Your watchlist
    </a>
  );
}
