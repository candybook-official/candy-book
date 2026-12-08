'use client';

import { usePrivy } from '@privy-io/react-auth';
import { useMe } from './client';
import Img from './Img';

function short(a) {
  return a ? `${a.slice(0, 4)}…${a.slice(-4)}` : '';
}

// Header account button: shows your verified X name (or your wallet), and turns into "Sign out" on hover.
// On touch screens, where nothing hovers, it shows both.
function PrivyAuthButton() {
  const { ready, authenticated, login, logout, user } = usePrivy();
  const me = useMe();
  // While sign-in is still starting on a new page, show the account remembered from the last page.
  if (!ready) return me.cached ? <AccountButton p={me.cached.profile} label={labelOf(me.cached.profile, me.cached.wallet)} /> : <button className="btn ghost" disabled>…</button>;
  if (!authenticated) {
    return (
      <button type="button" className="btn primary" onClick={login} data-umami-event="sign-in-click">
        Sign in
      </button>
    );
  }
  const p = me.profile;
  const label = p ? labelOf(p) : user?.twitter?.username ? `@${user.twitter.username}` : short(me.wallet || user?.wallet?.address) || 'Signed in';
  return <AccountButton p={p} label={label} onClick={logout} />;
}

const labelOf = (p, wallet) => (p ? p.name || `@${p.handle}` : short(wallet) || 'Signed in');

function AccountButton({ p, label, onClick }) {
  return (
    <button type="button" className="btn ghost account-btn" onClick={onClick} aria-label={`Sign out (${label})`} title="Sign out">
      {p?.avatar && <Img className="account-avatar" src={p.avatar} alt="" referrerPolicy="no-referrer" />}
      <span className="account-swap">
        <span className="account-label">{label}</span>
        <span className="account-out" aria-hidden="true">
          Sign out
        </span>
      </span>
    </button>
  );
}

export default function AuthButton() {
  if (!process.env.NEXT_PUBLIC_PRIVY_APP_ID) {
    return <span className="note">Add NEXT_PUBLIC_PRIVY_APP_ID to sign in</span>;
  }
  return <PrivyAuthButton />;
}
