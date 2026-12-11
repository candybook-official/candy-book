import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import { createBurnCheckedInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { query } from './db';
import { getSettings } from './settings';
import { getPrices } from './price';
import { getTokenMeta } from './token-market';
import { centsToRaw, formatTokens } from './token-math.mjs';
import { splitFee } from './fee-math.mjs';
import { treasuryPublicKey } from './keys';
import { buildTransaction, explainTxError, findByReference, getTokenRaw, isWalletAddress, sendSignedTransaction, simulateTransaction, tokenProgramId, transferIx } from './solana';
import { messageHash } from './tx-verify';
import { txLog } from './tx-log';

/*
 * Public API accounts.
 *
 * Plans (per account, not per key):
 *   free    — 20 requests a minute, 5,000 a day, read-only.
 *   builder — 120 a minute, 100,000 a day, read + trade.       $29 / 30 days (admin can change)
 *   pro     — 600 a minute, 1,000,000 a day, read + trade.     $99 / 30 days (admin can change)
 * Paid plans are bought 30 days at a time in $CANDYBOOK at the live price: half to the treasury, half
 * burned, like every other fee. Buying the same plan again adds 30 days; moving up to Pro turns the
 * Builder days left into Pro days at the price ratio.
 *
 * Keys look like cb_live_<32 random chars>. They're shown once; only a sha256 is stored.
 */

export class ApiError extends Error {
  constructor(message, status = 400, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export const PLAN_DAYS = 30;
const LIMITS = {
  free: { perMin: 20, perDay: 5_000, trade: false, keys: 2 },
  builder: { perMin: 120, perDay: 100_000, trade: true, keys: 5 },
  pro: { perMin: 600, perDay: 1_000_000, trade: true, keys: 10 },
};
const ORDER = ['free', 'builder', 'pro'];

/** Every plan with its limits and current price. */
export async function plans() {
  const s = await getSettings();
  return {
    free: { id: 'free', name: 'Free', usd: 0, ...LIMITS.free },
    builder: { id: 'builder', name: 'Builder', usd: s.apiBuilderUsd, ...LIMITS.builder },
    pro: { id: 'pro', name: 'Pro', usd: s.apiProUsd, ...LIMITS.pro },
  };
}

export const hashKey = (key) => createHash('sha256').update(String(key)).digest('hex');

/** The account's plan right now: { plan, until } (free when nothing was bought or it ran out). */
export async function accountPlan(userId) {
  const [a] = await query('SELECT plan, plan_until FROM api_accounts WHERE user_id = ?', [userId]);
  if (!a || !a.plan_until || new Date(a.plan_until).getTime() <= Date.now() || !LIMITS[a.plan]) return { plan: 'free', until: null };
  return { plan: a.plan, until: a.plan_until };
}

export const limitsOf = (plan) => LIMITS[plan] ?? LIMITS.free;

// ── keys ──

export async function listKeys(userId) {
  const rows = await query(
    `SELECT k.id, k.name, k.prefix, k.created_at, k.last_used_at, k.revoked_at, k.banned_at, k.ban_reason, k.blocked_until,
            COALESCE(u.requests, 0) AS today
     FROM api_keys k LEFT JOIN api_usage u ON u.key_id = k.id AND u.day = UTC_DATE()
     WHERE k.user_id = ? AND k.revoked_at IS NULL ORDER BY k.created_at DESC`,
    [userId]
  );
  return rows.map((k) => ({
    id: k.id,
    name: k.name,
    prefix: k.prefix,
    createdAt: k.created_at,
    lastUsedAt: k.last_used_at,
    today: Number(k.today),
    banned: Boolean(k.banned_at),
    banReason: k.ban_reason,
    blockedUntil: k.blocked_until && new Date(k.blocked_until).getTime() > Date.now() ? k.blocked_until : null,
  }));
}

export async function createKey(user, name) {
  if (!isWalletAddress(user.wallet_address)) throw new ApiError('Sign in with a Solana wallet first');
  const clean = String(name ?? '').trim().slice(0, 60) || 'My key';
  const { plan } = await accountPlan(user.id);
  const [{ n }] = await query('SELECT COUNT(*) AS n FROM api_keys WHERE user_id = ? AND revoked_at IS NULL', [user.id]);
  if (Number(n) >= limitsOf(plan).keys) throw new ApiError(`Your plan allows ${limitsOf(plan).keys} keys. Revoke one first.`);
  const [banned] = await query('SELECT 1 FROM api_keys WHERE user_id = ? AND banned_at IS NOT NULL AND revoked_at IS NULL LIMIT 1', [user.id]);
  if (banned) throw new ApiError("One of your keys is banned for abuse, so you can't make new ones. Contact Candybook.");
  const secret = `cb_live_${randomBytes(24).toString('base64url')}`;
  const id = randomUUID();
  await query('INSERT INTO api_keys (id, user_id, name, prefix, key_hash) VALUES (?, ?, ?, ?, ?)', [id, user.id, clean, `${secret.slice(0, 12)}…`, hashKey(secret)]);
  return { id, name: clean, key: secret };
}

export async function revokeKey(user, id) {
  const r = await query('UPDATE api_keys SET revoked_at = UTC_TIMESTAMP() WHERE id = ? AND user_id = ? AND revoked_at IS NULL', [String(id).slice(0, 36), user.id]);
  if (!r.affectedRows) throw new ApiError('Key not found', 404);
  return { revoked: true };
}

/** Everything the Developers page shows. */
export async function developerOverview(user) {
  const [p, keys, current, usage] = await Promise.all([
    plans(),
    listKeys(user.id),
    accountPlan(user.id),
    query(
      `SELECT DATE_FORMAT(u.day, '%Y-%m-%d') AS day, SUM(u.requests) AS requests FROM api_usage u JOIN api_keys k ON k.id = u.key_id
       WHERE k.user_id = ? AND u.day > UTC_DATE() - INTERVAL 14 DAY GROUP BY u.day ORDER BY u.day`,
      [user.id]
    ),
  ]);
  return {
    plans: Object.values(p),
    plan: current.plan,
    planUntil: current.until,
    limits: limitsOf(current.plan),
    keys,
    usage: usage.map((u) => ({ day: u.day, requests: Number(u.requests) })),
  };
}

// ── buying a plan ──

/** What buying `plan` now gives: the days added and the new end date. */
async function planChange(userId, plan, p) {
  const current = await accountPlan(userId);
  const now = Date.now();
  const left = current.until ? Math.max(0, new Date(current.until).getTime() - now) : 0;
  if (current.plan !== 'free' && ORDER.indexOf(plan) < ORDER.indexOf(current.plan)) {
    throw new ApiError(`You're on ${p[current.plan].name} until ${new Date(current.until).toUTCString().slice(5, 16)}. You can switch to ${p[plan].name} after it ends.`);
  }
  // Same plan: add 30 days. Moving up: the days left are worth (old price / new price) as many days.
  const carried = current.plan === plan ? left : current.plan === 'free' ? 0 : Math.floor((left * p[current.plan].usd) / p[plan].usd);
  return { until: new Date(now + carried + PLAN_DAYS * 86_400_000), carriedDays: Math.round(carried / 86_400_000) };
}

export async function preparePlanPayment(user, plan) {
  const wallet = user.wallet_address;
  if (!isWalletAddress(wallet)) throw new ApiError('Sign in with a Solana wallet first');
  const p = await plans();
  if (!p[plan] || plan === 'free') throw new ApiError('Pick Builder or Pro');
  const change = await planChange(user.id, plan, p);
  const [meta, prices] = await Promise.all([getTokenMeta(), getPrices({ fresh: true })]);
  const cents = Math.round(p[plan].usd * 100);
  const amountRaw = centsToRaw(cents, prices.token, meta.decimals);
  const { treasury, burn } = splitFee(amountRaw, 10000);
  const bal = await getTokenRaw(wallet, meta.mint, meta.tokenProgram);
  if (bal < amountRaw) {
    const shortUsd = (Number(amountRaw - bal) / 10 ** meta.decimals) * prices.token;
    return { needTopUp: { cents: Math.max(100, Math.ceil(shortUsd * 100) + 1) } };
  }
  const mint = new PublicKey(meta.mint);
  const program = tokenProgramId(meta.tokenProgram);
  const payer = new PublicKey(wallet);
  const from = getAssociatedTokenAddressSync(mint, payer, true, program);
  const ixs = [];
  if (treasury > 0n) ixs.push(await transferIx(from, mint, getAssociatedTokenAddressSync(mint, treasuryPublicKey(), true, program), payer, treasury, meta.decimals, program));
  if (burn > 0n) ixs.push(createBurnCheckedInstruction(from, mint, payer, burn, meta.decimals, [], program));
  const built = await buildTransaction({ payer, instructions: ixs, computeUnits: 60_000, reference: true });
  const sim = await simulateTransaction(built.transaction);
  if (!sim.ok) throw new ApiError(explainTxError(sim.err, sim.logs));
  const id = randomUUID();
  await query(
    `INSERT INTO api_payments (id, user_id, wallet, plan, days, usd_cents, amount_raw, treasury_raw, burn_raw, message_hash, reference)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, user.id, wallet, plan, PLAN_DAYS, cents, amountRaw.toString(), treasury.toString(), burn.toString(), messageHash(built.transaction), built.reference]
  );
  return {
    id,
    transaction: built.transaction,
    summary: `${p[plan].name} API plan for ${PLAN_DAYS} days: ${formatTokens(amountRaw, meta.decimals, 2)} $${meta.symbol} (≈ $${p[plan].usd.toFixed(2)}). Half goes to the treasury, half is burned.${
      change.carriedDays ? ` Your ${change.carriedDays} days left carry over.` : ''
    } Active until ${change.until.toUTCString().slice(5, 16)}.`,
  };
}

/** Books a plan payment that landed (once, whoever gets here first: the site or the worker). */
async function confirmPlanPayment(pay, signature) {
  const r = await query("UPDATE api_payments SET status = 'CONFIRMED', signature = ?, confirmed_at = UTC_TIMESTAMP() WHERE id = ? AND status = 'PENDING'", [signature, pay.id]);
  if (!r.affectedRows) return false;
  const p = await plans();
  const { until } = await planChange(pay.user_id, pay.plan, p).catch(() => ({ until: new Date(Date.now() + PLAN_DAYS * 86_400_000) }));
  await query(
    `INSERT INTO api_accounts (user_id, plan, plan_until) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE plan = VALUES(plan), plan_until = VALUES(plan_until)`,
    [pay.user_id, pay.plan, until]
  );
  await query(
    `INSERT IGNORE INTO fee_ledger (tx_signature, kind, payer_wallet, gross_raw, fee_bps, fee_raw, treasury_raw, burn_raw, holder)
     VALUES (?, 'api', ?, ?, 10000, ?, ?, ?, 0)`,
    [signature, pay.wallet, pay.amount_raw, pay.amount_raw, pay.treasury_raw, pay.burn_raw]
  ).catch(() => undefined);
  forgetPlan(pay.user_id);
  await txLog({ userId: pay.user_id, kind: 'API', refId: pay.id, stage: 'plan', ok: true, message: `${pay.plan} plan until ${until.toISOString()}`, details: { signature } });
  return true;
}

export async function submitPlanPayment(user, id, signed) {
  const [pay] = await query('SELECT * FROM api_payments WHERE id = ? AND user_id = ?', [String(id).slice(0, 36), user.id]);
  if (!pay) throw new ApiError('Not found', 404);
  if (pay.status !== 'PENDING') throw new ApiError(pay.status === 'CONFIRMED' ? 'Already paid' : pay.error ?? 'This one failed, start again');
  if (Date.now() - new Date(pay.created_at).getTime() > 3 * 60_000) {
    await query("UPDATE api_payments SET status = 'FAILED', error = 'Expired' WHERE id = ? AND status = 'PENDING'", [pay.id]);
    throw new ApiError('That took too long. Start again.');
  }
  let hash;
  try {
    hash = messageHash(signed);
  } catch {
    throw new ApiError('Invalid signed transaction');
  }
  if (hash !== pay.message_hash) throw new ApiError("That transaction doesn't match the one we prepared");
  let signature;
  try {
    signature = await sendSignedTransaction(signed, pay.wallet);
  } catch (e) {
    await query("UPDATE api_payments SET status = 'FAILED', error = ? WHERE id = ? AND status = 'PENDING'", [String(e.message).slice(0, 1000), pay.id]);
    throw new ApiError(explainTxError(e.message, e.logs ?? []));
  }
  await confirmPlanPayment(pay, signature);
  return { signature };
}

/** Worker: plan payments signed but not sent back through the site. Find them on chain, or drop them. */
export async function settleStalePlanPayments() {
  const rows = await query("SELECT * FROM api_payments WHERE status = 'PENDING' AND created_at < UTC_TIMESTAMP() - INTERVAL 150 SECOND ORDER BY created_at LIMIT 10");
  for (const pay of rows) {
    const found = await findByReference(pay.reference).catch(() => undefined);
    if (found === undefined) continue;
    if (found?.signature) await confirmPlanPayment(pay, found.signature);
    else await query("UPDATE api_payments SET status = 'FAILED', error = 'Not sent' WHERE id = ? AND status = 'PENDING'", [pay.id]);
  }
  return rows.length > 0;
}

// Cached plans for the request gate (cleared when a plan is bought).
const planCache = (globalThis.__cbPlanCache ??= new Map());
export function forgetPlan(userId) {
  planCache.delete(String(userId));
}
export async function cachedPlan(userId) {
  const hit = planCache.get(String(userId));
  if (hit && Date.now() - hit.at < 60_000) return hit.value;
  const value = await accountPlan(userId);
  planCache.set(String(userId), { at: Date.now(), value });
  return value;
}
