import { randomUUID } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { getPool, query } from '../db';
import { getSettings } from '../settings';
import { getPrices } from '../price';
import { getTokenMeta } from '../token-market';
import { centsToRaw, formatTokens } from '../token-math.mjs';
import { aiVaultPublicKey } from '../keys';
import { messageHash } from '../tx-verify';
import { txLog } from '../tx-log';
import { buildTransaction, explainTxError, findByReference, getTokenRaw, isWalletAddress, sendSignedTransaction, simulateTransaction, tokenProgramId, transferIx } from '../solana';
import { AiError } from './errors';
import { MICRO } from './pricing';

/*
 * AI credits: a prepaid USD balance (kept in micro-units). Top-ups are paid in $CANDYBOOK at the live
 * price and go in full to the AI vault. Charges are taken before a run starts and given back if the
 * run fails. Credits never expire and aren't refundable.
 */

async function withTx(fn) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const out = await fn(conn);
    await conn.commit();
    return out;
  } catch (e) {
    await conn.rollback().catch(() => undefined);
    throw e;
  } finally {
    conn.release();
  }
}

export async function account(userId) {
  const [a] = await query('SELECT balance, topped_up, spent FROM ai_accounts WHERE user_id = ?', [userId]);
  return { balance: Number(a?.balance ?? 0), toppedUp: Number(a?.topped_up ?? 0), spent: Number(a?.spent ?? 0) };
}

/**
 * Takes `amount` (USD micro) from the balance. Throws AiError when there isn't enough.
 * Runs inside `conn` when given (so a job row and its charge are saved together).
 */
export async function debit(userId, amount, { jobId = null, providerCost = null, note = null } = {}, conn = null) {
  const run = async (c) => {
    const [r] = await c.execute('UPDATE ai_accounts SET balance = balance - ?, spent = spent + ? WHERE user_id = ? AND balance >= ?', [amount, amount, userId, amount]);
    if (!r.affectedRows) throw new AiError('Not enough AI credits. Add credits to continue.');
    const [[a]] = await c.execute('SELECT balance FROM ai_accounts WHERE user_id = ?', [userId]);
    await c.execute('INSERT INTO ai_ledger (user_id, kind, amount, balance_after, provider_cost, job_id, ref, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
      userId,
      'charge',
      -amount,
      a.balance,
      providerCost,
      jobId,
      jobId ? `c:${jobId}` : null,
      note ? String(note).slice(0, 200) : null,
    ]);
    return Number(a.balance);
  };
  if (amount <= 0) return (await account(userId)).balance;
  return conn ? run(conn) : withTx(run);
}

/** Gives a failed job's charge back, once. */
export async function refund(userId, jobId, amount, note = 'Run failed') {
  if (!(amount > 0)) return false;
  return withTx(async (c) => {
    const [ins] = await c.execute('INSERT IGNORE INTO ai_ledger (user_id, kind, amount, balance_after, job_id, ref, note) VALUES (?, ?, ?, 0, ?, ?, ?)', [
      userId,
      'refund',
      amount,
      jobId,
      `r:${jobId}`,
      String(note).slice(0, 200),
    ]);
    if (!ins.affectedRows) return false;
    await c.execute('UPDATE ai_accounts SET balance = balance + ?, spent = GREATEST(spent - ?, 0) WHERE user_id = ?', [amount, amount, userId]);
    const [[a]] = await c.execute('SELECT balance FROM ai_accounts WHERE user_id = ?', [userId]);
    await c.execute('UPDATE ai_ledger SET balance_after = ? WHERE id = ?', [a.balance, ins.insertId]);
    return true;
  });
}

async function credit(userId, amount, ref, note) {
  return withTx(async (c) => {
    const [ins] = await c.execute('INSERT IGNORE INTO ai_ledger (user_id, kind, amount, balance_after, ref, note) VALUES (?, ?, ?, 0, ?, ?)', [userId, 'topup', amount, ref, note]);
    if (!ins.affectedRows) return false;
    await c.execute('INSERT INTO ai_accounts (user_id, balance, topped_up) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE balance = balance + VALUES(balance), topped_up = topped_up + VALUES(topped_up)', [
      userId,
      amount,
      amount,
    ]);
    const [[a]] = await c.execute('SELECT balance FROM ai_accounts WHERE user_id = ?', [userId]);
    await c.execute('UPDATE ai_ledger SET balance_after = ? WHERE id = ?', [a.balance, ins.insertId]);
    return true;
  });
}

export async function ledger(userId, page = 1) {
  const p = Math.max(1, Math.min(500, Number(page) || 1));
  const rows = await query(`SELECT id, kind, amount, balance_after, job_id, note, created_at FROM ai_ledger WHERE user_id = ? ORDER BY id DESC LIMIT 30 OFFSET ${(p - 1) * 30}`, [userId]);
  return rows.map((r) => ({ id: Number(r.id), kind: r.kind, amount: Number(r.amount), balanceAfter: Number(r.balance_after), jobId: r.job_id, note: r.note, at: r.created_at }));
}

// ── top-ups ──

export async function prepareTopup(user, usdInput) {
  const wallet = user.wallet_address;
  if (!isWalletAddress(wallet)) throw new AiError('Sign in with a Solana wallet first');
  const s = await getSettings();
  const usd = Math.round(Number(usdInput) * 100) / 100;
  if (!Number.isFinite(usd) || usd < s.aiMinTopupUsd) throw new AiError(`The smallest top-up is $${s.aiMinTopupUsd}`);
  if (usd > 100_000) throw new AiError('The largest top-up is $100,000');
  let vault;
  try {
    vault = aiVaultPublicKey();
  } catch {
    throw new AiError('Adding credits is not available yet');
  }
  const [meta, prices] = await Promise.all([getTokenMeta(), getPrices({ fresh: true })]);
  const cents = Math.round(usd * 100);
  const amountRaw = centsToRaw(cents, prices.token, meta.decimals);
  const bal = await getTokenRaw(wallet, meta.mint, meta.tokenProgram);
  if (bal < amountRaw) {
    const shortUsd = (Number(amountRaw - bal) / 10 ** meta.decimals) * prices.token;
    return { needTopUp: { cents: Math.max(100, Math.ceil(shortUsd * 100) + 1) } };
  }
  const mint = new PublicKey(meta.mint);
  const program = tokenProgramId(meta.tokenProgram);
  const payer = new PublicKey(wallet);
  const from = getAssociatedTokenAddressSync(mint, payer, true, program);
  const to = getAssociatedTokenAddressSync(mint, vault, true, program);
  const ixs = [
    createAssociatedTokenAccountIdempotentInstruction(payer, to, vault, mint, program),
    await transferIx(from, mint, to, payer, amountRaw, meta.decimals, program),
  ];
  const built = await buildTransaction({ payer, instructions: ixs, computeUnits: 80_000, reference: true });
  const sim = await simulateTransaction(built.transaction);
  if (!sim.ok) throw new AiError(explainTxError(sim.err, sim.logs));
  const id = randomUUID();
  await query('INSERT INTO ai_topups (id, user_id, wallet, usd_cents, amount_raw, message_hash, reference) VALUES (?, ?, ?, ?, ?, ?, ?)', [
    id,
    user.id,
    wallet,
    cents,
    amountRaw.toString(),
    messageHash(built.transaction),
    built.reference,
  ]);
  return {
    id,
    transaction: built.transaction,
    summary: `AI credits: $${usd.toFixed(2)} for ${formatTokens(amountRaw, meta.decimals, 2)} $${meta.symbol}. Credits never expire and aren't refundable.`,
  };
}

async function confirmTopup(t, signature) {
  const r = await query("UPDATE ai_topups SET status = 'CONFIRMED', signature = ? WHERE id = ? AND status = 'PENDING'", [signature, t.id]);
  if (!r.affectedRows) return false;
  await credit(Number(t.user_id), Number(t.usd_cents) * (MICRO / 100), `t:${t.id}`, `$${(Number(t.usd_cents) / 100).toFixed(2)} top-up`);
  await txLog({ userId: t.user_id, kind: 'AI_CREDITS', refId: t.id, stage: 'pay', ok: true, message: `$${(Number(t.usd_cents) / 100).toFixed(2)}`, details: { signature } });
  return true;
}

export async function submitTopup(user, id, signed) {
  const [t] = await query('SELECT * FROM ai_topups WHERE id = ? AND user_id = ?', [String(id ?? '').slice(0, 36), user.id]);
  if (!t) throw new AiError('Not found');
  if (t.status !== 'PENDING') throw new AiError(t.status === 'CONFIRMED' ? 'Already added' : t.error ?? 'This one failed, start again');
  if (Date.now() - new Date(t.created_at).getTime() > 3 * 60_000) {
    await query("UPDATE ai_topups SET status = 'FAILED', error = 'Expired' WHERE id = ? AND status = 'PENDING'", [t.id]);
    throw new AiError('That took too long. Start again.');
  }
  let hash;
  try {
    hash = messageHash(signed);
  } catch {
    throw new AiError('Invalid signed transaction');
  }
  if (hash !== t.message_hash) throw new AiError("That transaction doesn't match the one we prepared");
  let signature;
  try {
    signature = await sendSignedTransaction(signed, t.wallet);
  } catch (e) {
    await query("UPDATE ai_topups SET status = 'FAILED', error = ? WHERE id = ? AND status = 'PENDING'", [String(e.message).slice(0, 300), t.id]);
    throw new AiError(explainTxError(e.message, e.logs ?? []));
  }
  await confirmTopup(t, signature);
  return { signature, account: await account(user.id) };
}

/** Top-ups whose wallet never reported back: look the transaction up by its reference. */
export async function settleStaleTopups() {
  const rows = await query("SELECT * FROM ai_topups WHERE status = 'PENDING' AND created_at < UTC_TIMESTAMP() - INTERVAL 150 SECOND ORDER BY created_at LIMIT 10");
  for (const t of rows) {
    const found = await findByReference(t.reference).catch(() => undefined);
    if (found === undefined) continue;
    if (found?.signature) await confirmTopup(t, found.signature);
    else await query("UPDATE ai_topups SET status = 'FAILED', error = 'Not sent' WHERE id = ? AND status = 'PENDING'", [t.id]);
  }
}

// ── admin ──

export async function creditTotals() {
  const [[t], [l], recent] = await Promise.all([
    query("SELECT COUNT(*) AS n, COALESCE(SUM(usd_cents), 0) AS cents FROM ai_topups WHERE status = 'CONFIRMED'"),
    query(
      `SELECT COALESCE(SUM(CASE WHEN kind = 'charge' THEN -amount ELSE 0 END), 0) AS charged,
              COALESCE(SUM(CASE WHEN kind = 'refund' THEN amount ELSE 0 END), 0) AS refunded,
              COALESCE(SUM(CASE WHEN kind = 'charge' THEN provider_cost ELSE 0 END), 0) AS cost
         FROM ai_ledger`
    ),
    query(
      `SELECT t.id, t.usd_cents, t.status, t.signature, t.created_at, u.wallet_address FROM ai_topups t LEFT JOIN users u ON u.id = t.user_id
        WHERE t.status = 'CONFIRMED' ORDER BY t.created_at DESC LIMIT 30`
    ),
  ]);
  const [{ held }] = await query('SELECT COALESCE(SUM(balance), 0) AS held FROM ai_accounts');
  // Refunded jobs had their cost given back too: count provider cost only for jobs that didn't fail.
  const [{ cost }] = await query("SELECT COALESCE(SUM(provider_cost), 0) AS cost FROM ai_jobs WHERE status = 'DONE'");
  return {
    topups: Number(t.n),
    toppedUpUsd: Number(t.cents) / 100,
    chargedUsd: (Number(l.charged) - Number(l.refunded)) / MICRO,
    providerCostUsd: Number(cost) / MICRO,
    unspentUsd: Number(held) / MICRO,
    recent: recent.map((r) => ({ id: r.id, usd: Number(r.usd_cents) / 100, wallet: r.wallet_address, signature: r.signature, at: r.created_at })),
  };
}
