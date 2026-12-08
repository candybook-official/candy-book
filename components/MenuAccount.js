'use client';

import { usePrivy } from '@privy-io/react-auth';
import { short, useMe } from './client';
import Img from './Img';
import Mark from './Mark';
import VerifiedIcon from './VerifiedIcon';

// Phone menu account pieces (phones can't hover, so name and sign-out are shown separately):
// <MenuProfile/> at the top of the menu, <MenuSignOut/> at the bottom.

/** `base` is the main site's address when the menu is shown on another host (the DAO). */
export function MenuProfile({ base = '' }) {
  const { ready, authenticated, login } = usePrivy();
  const me = useMe();
  if (!process.env.NEXT_PUBLIC_PRIVY_APP_ID) return null;
  if (!ready && !me.cached) return <div className="menu-profile skeleton" aria-hidden="true" />;
  if (ready && !authenticated) {
    return (
      <div className="menu-profile guest">
        <span className="menu-avatar" aria-hidden="true">
          <Mark width={40} />
        </span>
        <span className="menu-who">
          <strong>Hey there!</strong>
          <span className="note small">Sign in to start</span>
        </span>
        <button type="button" className="btn primary small-btn" onClick={login}>
          Sign in
        </button>
      </div>
    );
  }
  // Before sign-in has finished starting, show the account remembered from the last page.
  const p = ready ? me.profile : me.cached.profile;
  const wallet = ready ? me.wallet : me.cached.wallet;
  const name = p ? p.name || `@${p.handle}` : short(wallet) || 'Your account';
  return (
    <a className="menu-profile" href={wallet ? `${base}/u/${wallet}` : `${base}/wallet`}>
      <span className="menu-avatar" aria-hidden="true">
        {p?.avatar ? <Img src={p.avatar} alt="" referrerPolicy="no-referrer" /> : <Mark width={40} />}
      </span>
      <span className="menu-who">
        <strong>
          {name}
          {p && <VerifiedIcon size={15} />}
        </strong>
        <span className="note small">{p ? `@${p.handle}` : 'View your profile'}</span>
      </span>
      <span className="menu-go" aria-hidden="true">
        ›
      </span>
    </a>
  );
}

export function MenuSignOut() {
  const { ready, authenticated, logout } = usePrivy();
  if (!process.env.NEXT_PUBLIC_PRIVY_APP_ID || !ready || !authenticated) return null;
  return (
    <button type="button" className="btn ghost menu-signout" onClick={logout}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3" />
        <path d="M10 17l-5-5 5-5" />
        <path d="M5 12h11" />
      </svg>
      Sign out
    </button>
  );
}
