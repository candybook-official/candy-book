import { randomUUID } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import { query } from './db';
import { serverConfig, tokenCa } from './config';
import {
  buildSolTransfer,
  buildTokenTransfer,
  explainTxError,
  getConnection,
  getLamports,
  getTokenRaw,
  isWalletAddress,
  sendSignedTransaction,
  simulateTransaction,
  SendError,
} from './solana';
import { getTokenMeta } from './token-market';
import { getPrices } from './price';
import { centsToRaw, formatSol, formatTokens, parseTokenAmount, usdToLamports } from './token-math.mjs';
import { buildBuy, buildSell, SwapError } from './token-swap';
import { txLog } from './tx-log';
import { NameError, toWallet } from './sns';

/*
 * Wallet page actions (ported from OF On Chain): buy and sell the token (amounts in USD) and
 * withdraw SOL or the token. The server builds each transaction, the user's wallet signs it,
 * and the server sends it. Every attempt is recorded in wallet_txs.
 */

export class WalletError extends Error {}

// SOL kept aside for network fees and the rent of a new token account.
const FEE_RESERVE = 5_000_000n; // 0.005 SOL (a PumpSwap buy briefly opens a wSOL account too)
const RENT_EXEMPT_MIN = 890_880n; // smallest balance a new SOL account can have

function requireWallet(user) {
  if (!tokenCa) throw new WalletError('Buying and selling opens when the token launches');
  if (!isWalletAddress(user.wallet_address)) throw new WalletError('Sign in with a Solana wallet first');
  return user.wallet_address;
}

async function record(user, wallet, v) {
  const id = randomUUID();
  await query(
    `INSERT INTO wallet_txs (id, user_id, wallet, kind, usd_cents, sol_lamports, token_amount, to_address, route)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      user.id,
      wallet,
      v.kind,
      v.usdCents ?? null,
      v.solLamports != null ? v.solLamports.toString() : null,
      v.tokenAmount != null ? v.tokenAmount.toString() : null,
      v.toAddress ?? null,
      v.route ?? null,
    ]
  );
  return id;
}

/**
 * Buy tokens worth `cents` USD. `exact` (wallet page): exactly that amount. Otherwise (top-ups before
 * a payment) plus the buffer (TOKEN_BUY_BUFFER_PCT, default 10%), so price moves don't leave the user short.
 */
export async function prepareBuy(user, cents, { exact = false } = {}) {
  const wallet = requireWallet(user);
  if (!Number.isInteger(cents) || cents < 100 || cents > 5_000_000) throw new WalletError('Enter an amount between $1 and $50,000');
  const buyBufferPct = exact ? 0 : serverConfig().buyBufferPct;
  const withBuffer = Math.round(cents * (1 + buyBufferPct / 100));
  const [prices, meta] = await Promise.all([getPrices({ fresh: true }), getTokenMeta()]);
  const lamports = usdToLamports(withBuffer / 100, prices.sol);
  const summary = `Spend ${formatSol(lamports)} SOL (≈ $${(withBuffer / 100).toFixed(2)}${buyBufferPct ? `, includes ${buyBufferPct}% extra` : ''}) on $${meta.symbol}`;

  const sol = await getLamports(wallet);
  if (sol < lamports + FEE_RESERVE) {
    const needUsd = (Number(lamports + FEE_RESERVE - sol) / 1e9) * prices.sol;
    throw new WalletError(
      `Not enough SOL. You need about ${formatSol(lamports + FEE_RESERVE - sol)} SOL (≈ $${needUsd.toFixed(2)}) more. Send SOL to your wallet first.`
    );
  }
  const base = { usdCents: withBuffer, solPriceUsd: prices.sol, lamports, wallet };
  try {
    const built = await buildBuy(wallet, lamports);
    const id = await record(user, wallet, {
      kind: 'BUY',
      usdCents: withBuffer,
      solLamports: lamports,
      tokenAmount: built.expectedOut,
      route: built.route,
    });
    const out = formatTokens(built.expectedOut, meta.decimals, 0);
    await txLog({ userId: user.id, kind: 'BUY', refId: id, stage: 'prepare', ok: true, message: `Buy prepared: ${formatSol(lamports)} SOL → ${out} (simulated)`, details: { ...base, ...built.debug } });
    return { id, transaction: built.transaction, summary: `${summary} → about ${out} $${meta.symbol}` };
  } catch (e) {
    await txLog({ userId: user.id, kind: 'BUY', stage: e instanceof SwapError ? 'simulate' : 'prepare', ok: false, message: e.message, details: { ...base, ...(e instanceof SwapError ? e.details : { error: String(e.stack ?? e) }) } });
    if (e instanceof SwapError) throw new WalletError(e.message);
    throw new WalletError("Couldn't prepare the trade. Try again in a moment.");
  }
}

/** Sell tokens worth `cents` USD, or everything when `all` is set. */
export async function prepareSell(user, cents, all) {
  const wallet = requireWallet(user);
  const [prices, meta] = await Promise.all([getPrices({ fresh: true }).catch(() => null), getTokenMeta()]);
  const price = prices?.token || null;
  if (!price && !all) throw new WalletError("The token's price isn't available yet. Try again in a minute, or use Sell all.");
  const balance = await getTokenRaw(wallet, meta.mint, meta.tokenProgram);
  if (balance <= 0n) throw new WalletError(`You don't have any $${meta.symbol} to sell`);
  let raw;
  if (all) raw = balance;
  else {
    if (!cents || !Number.isInteger(cents) || cents < 100) throw new WalletError('Enter an amount of at least $1');
    raw = centsToRaw(cents, price, meta.decimals);
    if (raw > balance) raw = balance;
  }
  const summary = `Sell ${formatTokens(raw, meta.decimals, 0)} $${meta.symbol}${price ? ` (≈ $${((Number(raw) / 10 ** meta.decimals) * price).toFixed(2)})` : ''}`;
  const sol = await getLamports(wallet);
  if (sol < FEE_RESERVE) throw new WalletError('Add a little SOL (about 0.01) for network fees first');
  const base = { usdCents: cents, all, raw, tokenPriceUsd: price, wallet };
  try {
    const built = await buildSell(wallet, raw);
    const id = await record(user, wallet, { kind: 'SELL', usdCents: cents, tokenAmount: raw, solLamports: built.expectedOut, route: built.route });
    await txLog({ userId: user.id, kind: 'SELL', refId: id, stage: 'prepare', ok: true, message: `Sell prepared: ${formatTokens(raw, meta.decimals, 0)} → ${formatSol(built.expectedOut)} SOL (simulated)`, details: { ...base, ...built.debug } });
    return { id, transaction: built.transaction, summary: `${summary} for about ${formatSol(built.expectedOut)} SOL` };
  } catch (e) {
    await txLog({ userId: user.id, kind: 'SELL', stage: e instanceof SwapError ? 'simulate' : 'prepare', ok: false, message: e.message, details: { ...base, ...(e instanceof SwapError ? e.details : { error: String(e.stack ?? e) }) } });
    if (e instanceof SwapError) throw new WalletError(e.message);
    throw new WalletError("Couldn't prepare the trade. Try again in a moment.");
  }
}

/** Runs a withdrawal on the network first; a failure is logged and shown instead of asking the wallet. */
async function checkBySimulation(user, kind, tx, details) {
  let sim;
  try {
    sim = await simulateTransaction(tx);
  } catch (e) {
    await txLog({ userId: user.id, kind, stage: 'simulate', ok: false, message: 'Simulation request failed', details: { ...details, rpcError: e.message } });
    throw new WalletError("Couldn't check the transfer with the network. Try again in a moment.");
  }
  if (!sim.ok) {
    const message = explainTxError(sim.err, sim.logs);
    await txLog({ userId: user.id, kind, stage: 'simulate', ok: false, message, details: { ...details, err: sim.err, logs: sim.logs.slice(-15) } });
    throw new WalletError(message);
  }
}

/** Send SOL or the token to another address. `amount` is in SOL / tokens ("1.5"), or "max". */
export async function prepareWithdraw(user, asset, to, amount) {
  const wallet = requireWallet(user);
  const typed = to.trim();
  // A Solana name (devswitch.sol) is sent to the wallet it points to; the summary shows both.
  try {
    to = await toWallet(typed);
  } catch (e) {
    if (e instanceof NameError) throw new WalletError(e.message);
    throw e;
  }
  if (!isWalletAddress(to)) throw new WalletError("That isn't a valid Solana wallet address or .sol name");
  const toText = to === typed ? to : `${typed} (${to})`;
  if (to === wallet) throw new WalletError("That's your own wallet");
  const max = amount.trim().toLowerCase() === 'max';

  if (asset === 'SOL') {
    const balance = await getLamports(wallet);
    const keep = FEE_RESERVE / 3n; // ~0.0017 SOL for the fee
    const spendable = balance > keep ? balance - keep : 0n;
    const lamports = max ? spendable : parseTokenAmount(amount, 9);
    if (lamports === null || lamports <= 0n) throw new WalletError('Enter a valid SOL amount');
    if (lamports > spendable) throw new WalletError(`You can send at most ${formatSol(spendable)} SOL (a little is kept for the network fee)`);
    if ((await getConnection().getBalance(new PublicKey(to))) === 0 && lamports < RENT_EXEMPT_MIN) {
      throw new WalletError('A brand-new wallet needs at least 0.00089 SOL as its first deposit');
    }
    const summary = `Send ${formatSol(lamports)} SOL to ${toText}`;
    const built = await buildSolTransfer(wallet, to, lamports);
    await checkBySimulation(user, 'WITHDRAW_SOL', built.transaction, { lamports, to, wallet });
    const id = await record(user, wallet, { kind: 'WITHDRAW_SOL', solLamports: lamports, toAddress: to });
    await txLog({ userId: user.id, kind: 'WITHDRAW_SOL', refId: id, stage: 'prepare', ok: true, message: summary, details: { lamports, to } });
    return { id, transaction: built.transaction, summary };
  }

  const meta = await getTokenMeta();
  const balance = await getTokenRaw(wallet, meta.mint, meta.tokenProgram);
  const raw = max ? balance : parseTokenAmount(amount, meta.decimals);
  if (raw === null || raw <= 0n) throw new WalletError(`Enter a valid $${meta.symbol} amount`);
  if (raw > balance) throw new WalletError(`You only have ${formatTokens(balance, meta.decimals)} $${meta.symbol}`);
  const summary = `Send ${formatTokens(raw, meta.decimals)} $${meta.symbol} to ${toText}`;
  const sol = await getLamports(wallet);
  if (sol < FEE_RESERVE) throw new WalletError("Add a little SOL (about 0.01) for the network fee and the recipient's token account");
  const built = await buildTokenTransfer({ from: wallet, to, mint: meta.mint, decimals: meta.decimals, tokenProgram: meta.tokenProgram, raw });
  await checkBySimulation(user, 'WITHDRAW_TOKEN', built.transaction, { raw, to, wallet, mint: meta.mint });
  const id = await record(user, wallet, { kind: 'WITHDRAW_TOKEN', tokenAmount: raw, toAddress: to });
  await txLog({ userId: user.id, kind: 'WITHDRAW_TOKEN', refId: id, stage: 'prepare', ok: true, message: summary, details: { raw, to, mint: meta.mint } });
  return { id, transaction: built.transaction, summary };
}

/** Sends the signed transaction for a prepared action and records the result. */
export async function submitWalletTx(user, id, signed) {
  const [tx] = await query('SELECT * FROM wallet_txs WHERE id = ? AND user_id = ?', [id, user.id]);
  if (!tx) throw new WalletError('Not found');
  if (tx.status !== 'PENDING') throw new WalletError(tx.status === 'CONFIRMED' ? 'Already done' : tx.error ?? 'This one failed, start again');
  if (Date.now() - new Date(tx.created_at).getTime() > 3 * 60_000) {
    await query("UPDATE wallet_txs SET status = 'FAILED', error = 'Expired' WHERE id = ?", [id]);
    throw new WalletError('That took too long. Start again.');
  }
  try {
    const signature = await sendSignedTransaction(signed, tx.wallet);
    await query("UPDATE wallet_txs SET status = 'CONFIRMED', signature = ?, confirmed_at = NOW() WHERE id = ?", [signature, id]);
    await txLog({ userId: user.id, kind: tx.kind, refId: id, stage: 'confirm', ok: true, message: `Confirmed ${signature}`, details: { signature, route: tx.route } });
    return signature;
  } catch (e) {
    const error = e.message;
    await query("UPDATE wallet_txs SET status = 'FAILED', error = ? WHERE id = ?", [error.slice(0, 1000), id]);
    await txLog({ userId: user.id, kind: tx.kind, refId: id, stage: 'send', ok: false, message: error, details: e instanceof SendError ? { raw: e.raw, logs: e.logs.slice(-20) } : { error: String(e.stack ?? e) } });
    throw new WalletError(error);
  }
}
