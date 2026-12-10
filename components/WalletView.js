'use client';

import { runtimeSymbol } from './runtime';
import { SignInCard } from './SignInGate';
import CopyButton from './CopyButton';
import { useCallback, useEffect, useState } from 'react';
import { usePrivy } from '@privy-io/react-auth';
import { useExportWallet } from '@privy-io/react-auth/solana';
import WalletActions from './WalletActions';
import MyNfts from './MyNfts';
import { MyMarket } from './Market';
import ProfileVerify from './ProfileVerify';
import { useMe } from './client';
import Loader from './Loader';
import { PortfolioCard } from './Growth';

const symbol = runtimeSymbol;

function fmt(n, max = 4) {
  return Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: max });
}
/** Big balances in short form so they fit their card (48,706,404.08 → 48.71M); the exact amount is in the tooltip. */
function compact(n, max = 4) {
  const v = Number(n || 0);
  if (Math.abs(v) < 100_000) return fmt(v, max);
  return v.toLocaleString(undefined, { notation: 'compact', maximumFractionDigits: 2 });
}
function usd(n) {
  return Number(n || 0).toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
}

function ExportKey({ address }) {
  const { user } = usePrivy();
  const { exportWallet } = useExportWallet();
  const [error, setError] = useState('');
  // Only wallets Privy made for the user (X / email sign-in) can be exported; Phantom etc. already hold their own key.
  const embedded = user?.linkedAccounts?.some((a) => a.type === 'wallet' && a.address === address && a.walletClientType === 'privy');
  if (!embedded) return null;
  return (
    <div className="card stack tight">
      <p className="label">Your private key</p>
      <p className="note small">Export it to use this wallet in Phantom, Solflare or Backpack. Anyone with this key controls your wallet and everything in it, so never share it.</p>
      <button
        type="button"
        className="btn ghost"
        onClick={async () => {
          setError('');
          try {
            await exportWallet({ address });
          } catch (e) {
            setError(e?.message || "Couldn't open the export window. Try again.");
          }
        }}
      >
        Export private key
      </button>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

function Signed() {
  const me = useMe();
  const address = me.wallet;
  const [balances, setBalances] = useState(null);
  const [fee, setFee] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!address) return;
    setLoading(true);
    setError('');
    try {
      const [b, f] = await Promise.all([fetch(`/api/balances?wallet=${address}`).then((r) => r.json()), fetch(`/api/fee?wallet=${address}`).then((r) => r.json())]);
      if (b.error) throw new Error(b.error);
      if (f.error) throw new Error(f.error);
      setBalances(b);
      setFee(f);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [address]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  if (!me.ready) return <Loader page label="Loading your wallet" />;
  if (!me.authenticated) {
    return (
      <SignInCard title="Sign in to see your wallet" text="Sign in with X, email or a Solana wallet to see your balances, buy $CANDYBOOK and send funds." />
    );
  }
  if (!address) {
    return me.error ? (
      <p className="error center-note">{me.error}</p>
    ) : (
      <Loader page label="Setting up your wallet" />
    );
  }

  return (
    <div className="wallet-layout">
      <div className="stack">
        <div className="card stack wallet-card">
          <div className="row between wallet-head">
            <p className="label">Your wallet</p>
            <button type="button" className="btn ghost small-btn" onClick={refresh} disabled={loading}>
              {loading ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
          <div className="wallet-addr-row">
            <code className="addr">{address}</code>
            <CopyButton text={address} label="Copy wallet address" />
          </div>
        </div>

        {error && <p className="error">{error}</p>}

        <div className="grid2">
          <div className="card">
            <p className="label">SOL</p>
            <p className="big-num" title={fmt(balances?.sol, 9)}>
              {compact(balances?.sol)}
            </p>
            <p className="note">{usd(balances?.solUsd)}</p>
          </div>
          <div className="card">
            <p className="label">${symbol}</p>
            <p className="big-num" title={fmt(balances?.token, 6)}>
              {compact(balances?.token, 2)}
            </p>
            <p className="note">{usd(balances?.tokenUsd)}</p>
          </div>
        </div>

        <WalletActions wallet={address} onChange={refresh} />

        {fee && (
          <div className={`card fee ${fee.holder ? 'holder' : ''}`}>
            <p className="label">Your fee right now</p>
            <p className="big-num">{(fee.feeBps / 100).toFixed(1)}%</p>
            <p className="note">
              {fee.holder
                ? `Holder rate: you hold ${usd(fee.valueUsd)} of $${symbol}.`
                : `Hold ${usd(fee.shortfallUsd)} more of $${symbol} (${usd(fee.thresholdUsd)} total) to pay ${(fee.holderBps / 100).toFixed(1)}%.`}
            </p>
            <p className="note small">Checked live on every transaction · {new Date(fee.checkedAt).toLocaleTimeString()}</p>
          </div>
        )}
        <ExportKey address={address} />
      </div>
      <div className="stack">
        <PortfolioCard />
        <ProfileVerify />
        <MyNfts />
        <MyMarket />
      </div>
    </div>
  );
}

export default function WalletView() {
  if (!process.env.NEXT_PUBLIC_PRIVY_APP_ID) {
    return <p className="note">Add NEXT_PUBLIC_PRIVY_APP_ID to .env.local to sign in.</p>;
  }
  return <Signed />;
}
