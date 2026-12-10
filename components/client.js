'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { usePrivy } from '@privy-io/react-auth';
import { useCreateWallet, useSignMessage, useSignTransaction, useWallets } from '@privy-io/react-auth/solana';
import { runtimeSymbol } from './runtime';
import { celebrate } from './celebrate';

// Shared client helpers for the launchpad pages: API calls with the Privy token, wallet signing,
// and the prepare -> (top up) -> review -> sign -> send flow.

export const symbol = runtimeSymbol;
export const clusterName = process.env.NEXT_PUBLIC_SOLANA_CLUSTER === 'mainnet' ? 'mainnet' : 'devnet';
export const solscanTx = (sig) => `https://solscan.io/tx/${sig}${clusterName === 'mainnet' ? '' : '?cluster=devnet'}`;
export const solscanAccount = (a) => `https://solscan.io/account/${a}${clusterName === 'mainnet' ? '' : '?cluster=devnet'}`;
export const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : '');
export const sol = (lamports, dp = 4) => (Number(lamports || 0) / 1e9).toLocaleString(undefined, { maximumFractionDigits: dp });
export const usd = (n) => Number(n || 0).toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });

const b64ToBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const bytesToB64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
};

export class WalletCancelled extends Error {}

/** Umami custom event (no-op when analytics is off or blocked). */
export function track(name, data) {
  try {
    if (typeof window !== 'undefined' && window.umami?.track) window.umami.track(name, data);
  } catch {
    // analytics never breaks the page
  }
}

/*
 * The account the browser wallet (Phantom etc.) is on right now, kept by <WalletGuard>. Sent with every
 * API call so the server can refuse changes when it differs from the signed-in wallet (someone switched
 * accounts in their wallet without signing in again). Empty for X / email sign-ins.
 */
let activeWallet = '';
export const setActiveWallet = (a) => {
  activeWallet = a || '';
};
const walletHeader = () => (activeWallet ? { 'X-Wallet': activeWallet } : {});

function signError(e) {
  const msg = String(e?.message ?? e);
  if (/reject|denied|cancel|closed|abort|user declined|4001/i.test(msg)) return new WalletCancelled('You cancelled in your wallet.');
  if (/locked/i.test(msg)) return new Error('Your wallet is locked. Unlock it and try again.');
  if (/timeout|timed out/i.test(msg)) return new Error('Your wallet took too long to answer. Try again.');
  return new Error(msg.length > 160 ? "Your wallet couldn't sign this. Try again." : msg);
}

/** Signs a base64 transaction with the user's account wallet. */
export function useSigner(walletAddress) {
  const { wallets } = useWallets();
  const { signTransaction } = useSignTransaction();
  const walletFor = () => {
    const wallet = wallets.find((w) => w.address === walletAddress);
    if (!wallet) {
      throw new Error(wallets.length ? "Your account wallet isn't connected. Reconnect it and try again." : 'No Solana wallet connected. Sign in again.');
    }
    return wallet;
  };
  const input = (wallet, txBase64) => ({
    transaction: b64ToBytes(txBase64),
    wallet,
    chain: clusterName === 'mainnet' ? 'solana:mainnet' : 'solana:devnet',
    ...('privy:' in (wallet.standardWallet?.features ?? {}) ? { options: { uiOptions: { showWalletUIs: false } } } : {}),
  });
  const sign = async (txBase64) => {
    const wallet = walletFor();
    try {
      const { signedTransaction } = await signTransaction(input(wallet, txBase64));
      return bytesToB64(signedTransaction);
    } catch (e) {
      throw signError(e);
    }
  };
  /**
   * Several transactions with one approval: Phantom, Solflare and the like show a single "Approve N
   * transactions" prompt (Candybook account wallets sign without a prompt). Wallets that can't sign a
   * group are asked one at a time instead. Returns the signed transactions in the same order.
   */
  sign.many = async (txs) => {
    if (txs.length === 1) return [await sign(txs[0])];
    const wallet = walletFor();
    let out;
    try {
      out = await signTransaction(...txs.map((t) => input(wallet, t)));
    } catch (e) {
      const err = signError(e);
      if (err instanceof WalletCancelled) throw err;
      out = null; // this wallet can't sign a group: fall back to one by one
    }
    if (Array.isArray(out) && out.length === txs.length && out.every((o) => o?.signedTransaction?.length)) {
      return out.map((o) => bytesToB64(o.signedTransaction));
    }
    const signed = [];
    for (const t of txs) signed.push(await sign(t));
    return signed;
  };
  return sign;
}

/** Signs a text message with the user's account wallet (no transaction, no fee). Returns the base58 signature. */
export function useMessageSigner(walletAddress) {
  const { wallets } = useWallets();
  const { signMessage } = useSignMessage();
  return async (text) => {
    const wallet = wallets.find((w) => w.address === walletAddress);
    if (!wallet) {
      throw new Error(wallets.length ? "Your account wallet isn't connected. Reconnect it and try again." : 'No Solana wallet connected. Sign in again.');
    }
    try {
      const { signature } = await signMessage({ message: new TextEncoder().encode(text), wallet });
      const bs58 = (await import('bs58')).default;
      return bs58.encode(signature);
    } catch (e) {
      throw signError(e);
    }
  };
}

/** fetch with the Privy access token. Throws Error(message) on failure. */
export function useApi() {
  const { getAccessToken } = usePrivy();
  return useCallback(
    async (url, { method = 'GET', body } = {}) => {
      let res;
      try {
        const token = await getAccessToken();
        res = await fetch(url, {
          method,
          headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...walletHeader() },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          cache: 'no-store',
        });
      } catch {
        throw new Error('Connection problem. Check your internet and try again.');
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? (res.status >= 500 ? 'Something went wrong on our side. Try again.' : 'Something went wrong'));
      return data;
    },
    [getAccessToken]
  );
}

/** Uploads a file with a progress callback (0..1). */
export function useUpload() {
  const { getAccessToken } = usePrivy();
  return useCallback(
    async (url, file, onProgress) => {
      const token = await getAccessToken();
      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', url);
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
        xhr.setRequestHeader('Content-Type', 'application/octet-stream');
        if (activeWallet) xhr.setRequestHeader('X-Wallet', activeWallet);
        xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
        xhr.onload = () => {
          let data = {};
          try {
            data = JSON.parse(xhr.responseText);
          } catch {
            // not json
          }
          if (xhr.status >= 200 && xhr.status < 300) resolve(data);
          else reject(new Error(data.error || (xhr.status === 413 ? 'The server refused this file size.' : 'Upload failed. Try again.')));
        };
        xhr.onerror = () => reject(new Error('Upload failed. Check your connection and try again.'));
        xhr.send(file);
      });
    },
    [getAccessToken]
  );
}

/*
 * The signed-in account (wallet, admin flag, verified X profile), shared by every useMe() on the page
 * and remembered in localStorage. On each page load the header shows the remembered account straight
 * away while the sign-in library starts, and /api/me is asked once for the whole page, not once per
 * component.
 */
const ME_KEY = 'cb-me';
let meData; // undefined until read from storage; then { uid, wallet, isAdmin, creator, profile } or null
let meFetched = ''; // the Privy user id /api/me was last answered for on this page
let meInflight = null;
const meListeners = new Set();

function readMe() {
  if (meData === undefined) {
    try {
      meData = JSON.parse(localStorage.getItem(ME_KEY) || 'null');
    } catch {
      meData = null;
    }
  }
  return meData;
}

function writeMe(d) {
  meData = d;
  try {
    if (d) localStorage.setItem(ME_KEY, JSON.stringify(d));
    else localStorage.removeItem(ME_KEY);
  } catch {
    // storage blocked: still shared in memory
  }
  meListeners.forEach((l) => l());
}

const subscribeMe = (l) => {
  meListeners.add(l);
  return () => meListeners.delete(l);
};

/** Ask the server for the account again (after verifying or unlinking an X profile, say). */
let meRefresher = null;
export function refreshMe() {
  meFetched = '';
  meRefresher?.();
}

/**
 * The signed-in user's account wallet (saved on first sign-in).
 * Signing in with X or email: Privy creates the wallet a moment after sign-in, so this keeps asking
 * until the wallet is there (and creates it if Privy hasn't after a few seconds) instead of waiting forever.
 * `cached` is the remembered account, for showing the header before sign-in has finished loading.
 */
export function useMe() {
  const { ready, authenticated, login, user } = usePrivy();
  const { wallets } = useWallets();
  const { createWallet } = useCreateWallet();
  const api = useApi();
  const stored = useSyncExternalStore(subscribeMe, readMe, () => null);
  const [error, setError] = useState('');
  const [nonce, setNonce] = useState(0);
  const solWallets = wallets.length;
  const userId = user?.id;
  const hasSolana = Boolean(user?.linkedAccounts?.some((a) => a.type === 'wallet' && a.chainType === 'solana'));
  const mine = stored && userId && stored.uid === userId ? stored : null;

  useEffect(() => {
    meRefresher = () => setNonce((n) => n + 1);
  }, []);

  // Signed out: forget the remembered account.
  useEffect(() => {
    if (ready && !authenticated && readMe()) writeMe(null);
  }, [ready, authenticated]);

  useEffect(() => {
    if (!authenticated || !userId) return undefined;
    // Already answered on this page (by this or another component) and the wallet is there.
    if (meFetched === userId && readMe()?.uid === userId && readMe()?.wallet) return undefined;
    let stop = false;
    let tries = 0;
    let timer;
    const ask = () => {
      if (!meInflight) {
        meInflight = api('/api/me', { method: 'POST' }).finally(() => {
          meInflight = null;
        });
      }
      return meInflight;
    };
    const tick = async () => {
      try {
        const d = await ask();
        if (stop) return;
        const w = d.user?.wallet_address || '';
        writeMe({ uid: userId, wallet: w, isAdmin: Boolean(d.isAdmin), creator: Boolean(d.creator), profile: d.profile ?? null });
        if (w) {
          meFetched = userId;
          setError('');
          return;
        }
      } catch (e) {
        if (!stop && tries >= 3) setError(e.message);
      }
      tries += 1;
      if (tries === 5 && !hasSolana) {
        try {
          await createWallet();
        } catch {
          // already has one, or the user closed the prompt: keep checking
        }
      }
      if (stop) return;
      if (tries < 40) timer = setTimeout(tick, tries < 10 ? 1000 : 3000);
      else setError("We couldn't set up your wallet. Refresh the page to try again.");
    };
    tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticated, userId, solWallets, api, nonce]);

  return {
    ready,
    authenticated,
    login,
    wallet: authenticated ? mine?.wallet || '' : '',
    error,
    isAdmin: authenticated && Boolean(mine?.isAdmin),
    // has started or launched a collection: the Dashboard shows in the menus
    isCreator: authenticated && Boolean(mine?.creator),
    profile: authenticated ? mine?.profile ?? null : null,
    cached: !ready ? stored : null,
  };
}

/** A popup. Without `onClose` it can't be dismissed (no close button, backdrop clicks do nothing). */
export function Modal({ title, onClose, children, wide = false }) {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className={wide ? 'modal wide' : 'modal'} onClick={(e) => e.stopPropagation()}>
        <div className="row between">
          <h2 className="modal-title">{title}</h2>
          {onClose && (
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          )}
        </div>
        {children}
      </div>
    </div>,
    document.body
  );
}

/**
 * prepare -> review -> sign -> send. If the server answers { needTopUp: { cents } }, the user is
 * offered to buy the missing $CANDYBOOK with SOL first (one extra signature), then we prepare again.
 */
export function useTxFlow(walletAddress, { prepareUrl, prepareBody, submitUrl }) {
  const api = useApi();
  const sign = useSigner(walletAddress);
  const [stage, setStage] = useState('idle'); // idle | topup | review | done
  const [prepared, setPrepared] = useState(null);
  const [topUp, setTopUp] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const lastBody = useRef(null);

  const fail = (e) => setError(e instanceof WalletCancelled ? 'You cancelled in your wallet. Nothing was charged.' : e.message);
  // A prepared transaction that was never signed: hand back what it held (an NFT, a listing, a curve step).
  const releaseHold = (p) => {
    if (p?.id) api('/api/holds/release', { method: 'POST', body: { ids: [p.id] } }).catch(() => undefined);
  };
  const unsigned = useRef(null); // the prepared one not yet signed, if any
  useEffect(() => () => releaseHold(unsigned.current), []); // eslint-disable-line react-hooks/exhaustive-deps

  /** `body` overrides prepareBody (e.g. which phase to mint in); a top-up re-prepares with the same body. */
  async function prepare(body) {
    const sendBody = body && !body.nativeEvent ? body : prepareBody ?? {};
    lastBody.current = sendBody;
    setBusy(true);
    setError('');
    try {
      const p = await api(prepareUrl, { method: 'POST', body: sendBody });
      if (p.needTopUp) {
        setTopUp(p.needTopUp);
        setStage('topup');
      } else {
        setPrepared(p);
        unsigned.current = p;
        setStage('review');
      }
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function buyTokens() {
    setBusy(true);
    setError('');
    try {
      const buy = await api('/api/wallet/prepare', { method: 'POST', body: { action: 'buy', cents: topUp.cents } });
      const signed = await sign(buy.transaction);
      await api('/api/wallet/submit', { method: 'POST', body: { id: buy.id, signed } });
      track('top-up', { cents: topUp.cents });
      setTopUp(null);
      setStage('idle');
      setBusy(false);
      await prepare(lastBody.current);
    } catch (e) {
      fail(e);
      setBusy(false);
    }
  }

  async function confirm() {
    setBusy(true);
    setError('');
    try {
      let signed;
      try {
        signed = await sign(prepared.transaction);
      } catch (e) {
        // Not signed (cancelled, or the wallet failed): nothing can land, so hand back what it held.
        releaseHold(prepared);
        unsigned.current = null;
        throw e;
      }
      unsigned.current = null;
      const r = await api(submitUrl, { method: 'POST', body: { id: prepared.id, signed } });
      setResult(r);
      setStage('done');
      if (r?.nft) celebrate([r.nft]);
      track('transaction', { flow: submitUrl.replace(/^\/api\//, ''), action: lastBody.current?.action ?? null });
    } catch (e) {
      fail(e);
      setPrepared(null);
      setStage('idle');
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    releaseHold(unsigned.current);
    unsigned.current = null;
    setStage('idle');
    setPrepared(null);
    setTopUp(null);
    setError('');
    setResult(null);
  }
  return { stage, prepared, topUp, busy, error, result, prepare, buyTokens, confirm, reset };
}

/** Review / top-up / done screens for a useTxFlow. */
export function TxSteps({ flow, actionLabel, doneText, onDone }) {
  if (flow.stage === 'topup') {
    return (
      <div className="stack">
        <p className="note">
          You need a little more ${symbol} for this. We&apos;ll buy about {usd(flow.topUp.cents / 100)} with SOL from your wallet first (plus a small buffer), then continue.
        </p>
        {flow.error && <p className="error">{flow.error}</p>}
        <div className="row">
          <button type="button" className="btn ghost grow" onClick={flow.reset} disabled={flow.busy}>Cancel</button>
          <button type="button" className="btn primary grow" onClick={flow.buyTokens} disabled={flow.busy}>{flow.busy ? 'Working…' : `Buy $${symbol}`}</button>
        </div>
      </div>
    );
  }
  if (flow.stage === 'review') {
    return (
      <div className="stack">
        <div className="summary">{flow.prepared?.summary}</div>
        <p className="note small">Press {actionLabel} to approve. Wallet apps like Phantom ask you to confirm there too.</p>
        {flow.error && <p className="error">{flow.error}</p>}
        <div className="row">
          <button type="button" className="btn ghost grow" onClick={flow.reset} disabled={flow.busy}>Back</button>
          <button type="button" className="btn primary grow" onClick={flow.confirm} disabled={flow.busy}>{flow.busy ? 'Working…' : actionLabel}</button>
        </div>
      </div>
    );
  }
  if (flow.stage === 'done') {
    return (
      <div className="stack center-text">
        <p className="done-mark" aria-hidden="true">✓</p>
        <p className="done-text">{doneText}</p>
        {flow.result?.signature && (
          <a className="link" href={solscanTx(flow.result.signature)} target="_blank" rel="noopener noreferrer">View on Solscan</a>
        )}
        <button type="button" className="btn primary" onClick={onDone}>Done</button>
      </div>
    );
  }
  return flow.error ? <p className="error">{flow.error}</p> : null;
}

/**
 * In-site confirm dialog (instead of the browser's). Usage:
 *   const [confirm, confirmUi] = useConfirm();  ...  if (!(await confirm({ title, text, ok }))) return;  ...  {confirmUi}
 */
export function useConfirm() {
  const [ask, setAsk] = useState(null);
  const confirm = useCallback((opts) => new Promise((resolve) => setAsk({ ...opts, resolve })), []);
  const close = (answer) => {
    ask?.resolve(answer);
    setAsk(null);
  };
  const ui = ask ? (
    <Modal title={ask.title || 'Are you sure?'} onClose={() => close(false)}>
      <p className="note">{ask.text}</p>
      <div className="row">
        <button type="button" className="btn ghost grow" onClick={() => close(false)}>
          {ask.cancel || 'Cancel'}
        </button>
        <button type="button" className={`btn grow ${ask.danger ? 'danger' : 'primary'}`} onClick={() => close(true)} autoFocus>
          {ask.ok || 'OK'}
        </button>
      </div>
    </Modal>
  ) : null;
  return [confirm, ui];
}
