'use client';

import { useEffect, useState } from 'react';
import { usePrivy } from '@privy-io/react-auth';
import { useWallets } from '@privy-io/react-auth/solana';
import { Modal, setActiveWallet, short } from './client';

/*
 * Watches the browser wallet (Phantom, Solflare, Backpack…) for an account switch after sign-in.
 * If it moves to a different account than the one this session signed in with, everything is blocked
 * behind a popup until they switch back or sign in again with the new account, and the server refuses
 * changes too (see the X-Wallet check in lib/api.js). X / email sign-ins have nothing to watch.
 */

const PROVIDERS = () => [window.phantom?.solana, window.solflare, window.backpack].filter((p) => p && typeof p.on === 'function');

const isEmbedded = (w) => 'privy:' in (w.standardWallet?.features ?? {});

export default function WalletGuard() {
  const { authenticated, user, logout } = usePrivy();
  const { wallets } = useWallets();
  const [eventAddress, setEventAddress] = useState(undefined); // undefined: no event yet; null: switched to a hidden account
  const [busy, setBusy] = useState(false);

  // The wallets this session signed in with (not the Privy-made ones).
  const signedIn = (user?.linkedAccounts ?? [])
    .filter((a) => a.type === 'wallet' && a.chainType === 'solana' && a.walletClientType !== 'privy')
    .map((a) => a.address);
  const key = signedIn.join(',');

  // Account changes reported by the wallet extensions themselves.
  useEffect(() => {
    if (!authenticated || !key) return undefined;
    const subs = PROVIDERS().map((p) => {
      const onChange = (pk) => setEventAddress(pk ? (typeof pk === 'string' ? pk : pk.toBase58?.() ?? String(pk)) : null);
      p.on('accountChanged', onChange);
      return () => p.off?.('accountChanged', onChange) ?? p.removeListener?.('accountChanged', onChange);
    });
    return () => subs.forEach((off) => off());
  }, [authenticated, key]);

  // What the wallet is on now: the latest extension event, else the connected wallets Privy sees.
  const connected = wallets.filter((w) => !isEmbedded(w)).map((w) => w.address);
  let current = '';
  if (eventAddress !== undefined) current = eventAddress ?? 'another account';
  else if (connected.length && !connected.some((a) => signedIn.includes(a))) current = connected[0];
  else if (connected.length) current = connected.find((a) => signedIn.includes(a));
  const switched = Boolean(authenticated && signedIn.length && current && !signedIn.includes(current));

  useEffect(() => {
    if (!authenticated || !signedIn.length) setActiveWallet('');
    else setActiveWallet(current || signedIn[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticated, key, current]);

  if (!switched) return null;
  const signOut = async () => {
    setBusy(true);
    try {
      await logout();
    } finally {
      window.location.reload();
    }
  };
  return (
    <Modal title="Your wallet switched accounts">
      <div className="stack">
        <p>
          You signed in with <strong className="mono">{short(signedIn[0])}</strong>, but your wallet is now on{' '}
          <strong className="mono">{current === 'another account' ? 'another account' : short(current)}</strong>.
        </p>
        <p className="note">To keep your listings, offers and collections safe, nothing can be changed until you switch back in your wallet or sign in again with the new account.</p>
        <button type="button" className="btn primary" disabled={busy} onClick={signOut}>
          {busy ? 'Signing out…' : 'Sign out and use the new account'}
        </button>
        <p className="note small">Switched back? This closes by itself.</p>
      </div>
    </Modal>
  );
}
