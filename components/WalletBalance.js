'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMe } from './client';

// Header wallet button: your SOL balance, opens the wallet page. `mobile` is the phone / tablet version
// in the top bar (a chunkier candy pill); the desktop one sits right of search.

export function SolMark({ size = 18 }) {
  // Each copy needs its own gradient id: one inside a hidden element would blank the others.
  const id = `sol-g${useId().replace(/:/g, '')}`;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stop-color="#9945FF" />
          <stop offset="1" stop-color="#14F195" />
        </linearGradient>
      </defs>
      <path d="M6.2 15.6h13.3l-2.7 2.9H3.5zM6.2 5.5h13.3l-2.7 2.9H3.5zM16.8 10.55H3.5l2.7 2.9h13.3z" fill={`url(#${id})`} />
    </svg>
  );
}

const fmt = (n) => {
  if (n == null) return '…';
  if (n === 0) return '0';
  if (n < 0.001) return '<0.001';
  if (n < 10) return n.toLocaleString('en-US', { maximumFractionDigits: 3 });
  if (n < 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return n.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 });
};

// One fetch shared by both buttons on the page.
let shared = { wallet: '', at: 0, sol: null, inflight: null };
async function readSol(wallet, force) {
  if (!force && shared.wallet === wallet && Date.now() - shared.at < 20_000 && shared.sol != null) return shared.sol;
  if (shared.inflight && shared.wallet === wallet) return shared.inflight;
  shared.wallet = wallet;
  shared.inflight = fetch(`/api/balances?wallet=${wallet}`, { cache: 'no-store' })
    .then((r) => r.json())
    .then((d) => {
      if (typeof d.sol !== 'number') throw new Error('no balance');
      shared = { ...shared, at: Date.now(), sol: d.sol };
      return d.sol;
    })
    .finally(() => {
      shared.inflight = null;
    });
  return shared.inflight;
}

export default function WalletBalance({ mobile = false }) {
  const me = useMe();
  const path = usePathname() || '/';
  const wallet = me.authenticated ? me.wallet : '';
  const [sol, setSol] = useState(null);

  const load = useCallback(
    (force = false) => {
      if (!wallet) return;
      readSol(wallet, force)
        .then(setSol)
        .catch(() => undefined);
    },
    [wallet]
  );
  useEffect(() => {
    load();
    if (!wallet) return undefined;
    const t = setInterval(() => load(true), 60_000);
    const focus = () => load();
    window.addEventListener('focus', focus);
    // Anything that moves SOL (buys, sells, mints, withdrawals) can fire this to refresh at once.
    const refresh = () => load(true);
    window.addEventListener('cb:balance', refresh);
    return () => {
      clearInterval(t);
      window.removeEventListener('focus', focus);
      window.removeEventListener('cb:balance', refresh);
    };
  }, [wallet, load, path]);

  if (!wallet) return null;
  const on = path.startsWith('/wallet');
  return (
    <Link
      href="/wallet"
      className={`wallet-pill${mobile ? ' m' : ''}${on ? ' on' : ''}`}
      aria-label={`Wallet: ${fmt(sol)} SOL`}
      title="Your wallet"
      aria-current={on ? 'page' : undefined}
    >
      <span className="wallet-pill-mark">
        <SolMark size={mobile ? 16 : 18} />
      </span>
      <span className="wallet-pill-num">{fmt(sol)}</span>
      <span className="wallet-pill-unit">SOL</span>
    </Link>
  );
}
