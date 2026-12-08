'use client';

import NameHint from './NameHint';
import { runtimeSymbol } from './runtime';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { usePrivy } from '@privy-io/react-auth';
import { useSignTransaction, useWallets } from '@privy-io/react-auth/solana';

// Buy / Sell / Withdraw (ported from OF On Chain): prepare on the server, review, sign in the
// wallet, send through the server.

const symbol = runtimeSymbol;
const clusterName = process.env.NEXT_PUBLIC_SOLANA_CLUSTER === 'mainnet' ? 'mainnet' : 'devnet';

const b64ToBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const bytesToB64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
};

class WalletCancelled extends Error {}

function signError(e) {
  const msg = String(e?.message ?? e);
  if (/reject|denied|cancel|closed|abort|user declined|4001/i.test(msg)) return new WalletCancelled('You cancelled in your wallet.');
  if (/locked/i.test(msg)) return new Error('Your wallet is locked. Unlock it and try again.');
  if (/timeout|timed out/i.test(msg)) return new Error('Your wallet took too long to answer. Try again.');
  return new Error(msg.length > 160 ? "Your wallet couldn't sign this. Try again." : msg);
}

/** Signs a base64 transaction with the user's account wallet. */
function useSigner(walletAddress) {
  const { wallets } = useWallets();
  const { signTransaction } = useSignTransaction();
  return async (txBase64) => {
    const wallet = wallets.find((w) => w.address === walletAddress);
    if (!wallet) {
      throw new Error(wallets.length ? "Your account wallet isn't connected. Reconnect it and try again." : 'No Solana wallet connected. Sign in again.');
    }
    // Privy's own wallets (email / X sign-in): our review screen already showed what is approved.
    const isPrivyWallet = 'privy:' in (wallet.standardWallet?.features ?? {});
    try {
      const { signedTransaction } = await signTransaction({
        transaction: b64ToBytes(txBase64),
        wallet,
        chain: clusterName === 'mainnet' ? 'solana:mainnet' : 'solana:devnet',
        ...(isPrivyWallet ? { options: { uiOptions: { showWalletUIs: false } } } : {}),
      });
      return bytesToB64(signedTransaction);
    } catch (e) {
      throw signError(e);
    }
  };
}

function useApi() {
  const { getAccessToken } = usePrivy();
  return async (url, body) => {
    let res;
    try {
      const token = await getAccessToken();
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error('Connection problem. Check your internet and try again.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? (res.status >= 500 ? 'Something went wrong on our side. Try again.' : 'Something went wrong'));
    return data;
  };
}

/** Review -> sign -> send, shared by every action. */
function useFlow(walletAddress) {
  const sign = useSigner(walletAddress);
  const api = useApi();
  const [prepared, setPrepared] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(null);

  async function prepare(body) {
    setBusy(true);
    setError('');
    try {
      setPrepared(await api('/api/wallet/prepare', body));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function confirm() {
    if (!prepared) return;
    setBusy(true);
    setError('');
    try {
      const signed = await sign(prepared.transaction);
      const r = await api('/api/wallet/submit', { id: prepared.id, signed });
      setDone(r.signature);
    } catch (e) {
      setError(e instanceof WalletCancelled ? 'You cancelled in your wallet. Nothing was charged.' : e.message);
      setPrepared(null);
    } finally {
      setBusy(false);
    }
  }
  return { prepared, setPrepared, busy, error, done, prepare, confirm };
}

function Modal({ title, onClose, children }) {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="row between">
          <h2 className="modal-title">{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body
  );
}

function Review({ flow, label, warning }) {
  return (
    <div className="stack">
      {warning && <p className="warn">{warning}</p>}
      <div className="summary">{flow.prepared?.summary}</div>
      <p className="note small">Press {label} to approve. Phantom and other wallet apps ask you to confirm there too. Prices can move a little while it lands.</p>
      <div className="row">
        <button type="button" className="btn ghost grow" onClick={() => flow.setPrepared(null)} disabled={flow.busy}>Back</button>
        <button type="button" className="btn primary grow" onClick={flow.confirm} disabled={flow.busy}>{flow.busy ? 'Working…' : label}</button>
      </div>
    </div>
  );
}

function Done({ signature, text, onClose }) {
  const url = `https://solscan.io/tx/${signature}${clusterName === 'mainnet' ? '' : '?cluster=devnet'}`;
  return (
    <div className="stack center-text">
      <p className="done-mark" aria-hidden="true">✓</p>
      <p className="done-text">{text}</p>
      <a className="link" href={url} target="_blank" rel="noopener noreferrer">View on Solscan</a>
      <button type="button" className="btn primary" onClick={onClose}>Done</button>
    </div>
  );
}

function UsdInput({ value, onChange, presets }) {
  return (
    <div className="stack tight">
      <label className="usd-input">
        <span aria-hidden="true">$</span>
        <input type="number" inputMode="decimal" min="1" step="0.01" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Amount in US dollars" autoFocus />
      </label>
      <div className="row">
        {presets.map((p) => (
          <button key={p} type="button" className="preset" onClick={() => onChange(String(p))}>${p}</button>
        ))}
      </div>
    </div>
  );
}

function BuyDialog({ wallet, onClose }) {
  const flow = useFlow(wallet);
  const [usd, setUsd] = useState('25');
  const cents = Math.round(Number(usd) * 100);
  return (
    <Modal title={`Buy $${symbol}`} onClose={onClose}>
      {flow.done ? (
        <Done signature={flow.done} text={`$${symbol} bought`} onClose={onClose} />
      ) : flow.prepared ? (
        <Review flow={flow} label="Buy" />
      ) : (
        <div className="stack">
          <p className="note">How much do you want to buy, in dollars? You pay with SOL from your wallet.</p>
          <UsdInput value={usd} onChange={setUsd} presets={[10, 25, 50, 100]} />
          {flow.error && <p className="error">{flow.error}</p>}
          <button type="button" className="btn primary" disabled={flow.busy || !(cents >= 100)} onClick={() => flow.prepare({ action: 'buy', cents, exact: true })}>
            {flow.busy ? 'Preparing…' : 'Continue'}
          </button>
        </div>
      )}
    </Modal>
  );
}

function SellDialog({ wallet, onClose }) {
  const flow = useFlow(wallet);
  const [usd, setUsd] = useState('10');
  const cents = Math.round(Number(usd) * 100);
  return (
    <Modal title={`Sell $${symbol}`} onClose={onClose}>
      {flow.done ? (
        <Done signature={flow.done} text="Sold. The SOL is in your wallet." onClose={onClose} />
      ) : flow.prepared ? (
        <Review flow={flow} label="Sell" />
      ) : (
        <div className="stack">
          <p className="note">How much do you want to sell, in dollars? You receive SOL.</p>
          <UsdInput value={usd} onChange={setUsd} presets={[10, 25, 50, 100]} />
          {flow.error && <p className="error">{flow.error}</p>}
          <div className="row">
            <button type="button" className="btn ghost grow" disabled={flow.busy} onClick={() => flow.prepare({ action: 'sell', all: true })}>Sell all</button>
            <button type="button" className="btn primary grow" disabled={flow.busy || !(cents >= 100)} onClick={() => flow.prepare({ action: 'sell', cents })}>
              {flow.busy ? 'Preparing…' : 'Continue'}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function WithdrawDialog({ wallet, onClose }) {
  const flow = useFlow(wallet);
  const [asset, setAsset] = useState(null);
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const name = asset === 'SOL' ? 'SOL' : `$${symbol}`;
  return (
    <Modal title="Withdraw" onClose={onClose}>
      {flow.done ? (
        <Done signature={flow.done} text={`${name} sent`} onClose={onClose} />
      ) : flow.prepared ? (
        <Review flow={flow} label="Send" warning="Check the address carefully. Transfers on Solana can't be reversed." />
      ) : !asset ? (
        <div className="stack">
          <p className="note">What do you want to withdraw?</p>
          <div className="grid2">
            <button type="button" className="choice" onClick={() => setAsset('SOL')}>SOL</button>
            <button type="button" className="choice" onClick={() => setAsset('TOKEN')}>${symbol}</button>
          </div>
        </div>
      ) : (
        <div className="stack">
          <label className="field">
            <span className="label">Send {name} to</span>
            <input className="input mono" placeholder="Wallet address or .sol name" value={to} onChange={(e) => setTo(e.target.value.trim())} spellCheck={false} autoComplete="off" />
            <NameHint value={to} />
          </label>
          <label className="field">
            <span className="label">Amount ({name})</span>
            <span className="row">
              <input className="input grow" inputMode="decimal" placeholder="0.0" value={amount} onChange={(e) => setAmount(e.target.value)} />
              <button type="button" className="btn ghost" onClick={() => setAmount('max')}>Max</button>
            </span>
          </label>
          {flow.error && <p className="error">{flow.error}</p>}
          <div className="row">
            <button type="button" className="btn ghost grow" onClick={() => setAsset(null)} disabled={flow.busy}>Back</button>
            <button type="button" className="btn primary grow" disabled={flow.busy || !to || !amount} onClick={() => flow.prepare({ action: 'withdraw', asset, to, amount })}>
              {flow.busy ? 'Checking…' : 'Review'}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** The Buy / Sell / Withdraw buttons on the wallet page. `onChange` refreshes balances after closing. */
export default function WalletActions({ wallet, onChange }) {
  const [open, setOpen] = useState(null);
  const close = () => {
    setOpen(null);
    onChange?.();
  };
  return (
    <>
      <div className="actions-row">
        <button type="button" className="btn primary" onClick={() => setOpen('buy')}>Buy</button>
        <button type="button" className="btn ghost" onClick={() => setOpen('sell')}>Sell</button>
        <button type="button" className="btn ghost" onClick={() => setOpen('withdraw')}>Withdraw</button>
      </div>
      {open === 'buy' && <BuyDialog wallet={wallet} onClose={close} />}
      {open === 'sell' && <SellDialog wallet={wallet} onClose={close} />}
      {open === 'withdraw' && <WithdrawDialog wallet={wallet} onClose={close} />}
    </>
  );
}
