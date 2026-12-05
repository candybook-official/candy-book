import { randomUUID } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { query } from './db';
import { getTokenMeta } from './token-market';
import { formatTokens } from './token-math.mjs';
import { deployerKeypair, marketKeypair } from './keys';
import { buildTransaction, getConnection, sendSignedTransaction, settleSignature, signatureOf, tokenProgramId, transferIx } from './solana';
import { messageHash } from './tx-verify';
import { offerLeft } from './market';
import { txLog } from './tx-log';

/*
 * Marketplace background jobs, run by the launch worker:
 *  - expireOffersTick: an offer past its end gets whatever it still has locked sent back to the offerer.
 *    The deployer wallet pays the network fee (and the offerer's token account if they closed it),
 *    the market wallet signs for the tokens.
 *  - snapshotTick: keeps today's floor and listed count per collection, for the floor chart.
 */

const waitUntil = new Map(); // offer id -> time to try again after a failure
let lastSnapshot = 0;

/** Books a refund that landed: frees the offer and adds it to the activity log. */
async function refundDone(o, left, signature, hash) {
  await query("UPDATE market_offers SET status = 'EXPIRED', refund_sig = ?, reserved_by = NULL, reserved_until = NULL WHERE id = ?", [signature, o.id]);
  const [seen] = await query("SELECT 1 FROM market_trades WHERE offer_id = ? AND kind = 'expire' LIMIT 1", [o.id]);
  if (seen) return;
  const meta = await getTokenMeta();
  await query(
    `INSERT INTO market_trades (id, kind, collection_id, offer_id, asset, user_id, wallet, status, usd_cents, price_raw, message_hash, signature, confirmed_at)
     VALUES (?, 'expire', ?, ?, ?, ?, ?, 'CONFIRMED', ?, ?, ?, ?, UTC_TIMESTAMP())`,
    [randomUUID(), o.collection_id, o.id, o.asset, o.user_id, o.wallet, o.usd_cents, left.toString(), hash, signature]
  );
  await txLog({ userId: o.user_id, kind: 'MARKET', refId: o.id, stage: 'expire', ok: true, message: `Offer expired: ${formatTokens(left, meta.decimals, 2)} $${meta.symbol} refunded`, details: { signature } });
}

/** Puts an offer back to be refunded again (its earlier refund never landed). */
async function refundRetry(o) {
  await query("UPDATE market_offers SET status = 'ACTIVE', refund_sig = NULL, reserved_by = NULL, reserved_until = NULL WHERE id = ? AND status = 'EXPIRED'", [o.id]);
}

async function refund(o) {
  const left = offerLeft(o);
  const id = randomUUID();
  const r = await query(
    `UPDATE market_offers SET reserved_by = ?, reserved_until = UTC_TIMESTAMP() + INTERVAL 5 MINUTE
     WHERE id = ? AND status = 'ACTIVE' AND (reserved_until IS NULL OR reserved_until < UTC_TIMESTAMP())`,
    [id, o.id]
  );
  if (!r.affectedRows) return;
  if (left <= 0n) {
    await query("UPDATE market_offers SET status = 'EXPIRED', reserved_by = NULL, reserved_until = NULL WHERE id = ?", [o.id]);
    return;
  }
  const meta = await getTokenMeta();
  const mint = new PublicKey(meta.mint);
  const program = tokenProgramId(meta.tokenProgram);
  const market = marketKeypair();
  const deployer = deployerKeypair();
  const owner = new PublicKey(o.wallet);
  const to = getAssociatedTokenAddressSync(mint, owner, true, program);
  const from = getAssociatedTokenAddressSync(mint, market.publicKey, true, program);
  const built = await buildTransaction({
    payer: deployer.publicKey,
    instructions: [
      createAssociatedTokenAccountIdempotentInstruction(deployer.publicKey, to, owner, mint, program),
      await transferIx(from, mint, to, market.publicKey, left, meta.decimals, program),
    ],
    computeUnits: 80_000,
    signers: [deployer, market],
  });
  const signature = signatureOf(built.transaction);
  const hash = messageHash(built.transaction);
  // Marked first (and kept reserved), so a crash after sending can't refund twice.
  await query("UPDATE market_offers SET status = 'EXPIRED', refund_sig = ? WHERE id = ?", [signature, o.id]);
  try {
    await sendSignedTransaction(built.transaction, deployer.publicKey.toBase58());
  } catch (e) {
    const state = await settleSignature(signature, built.lastValidBlockHeight).catch(() => 'pending');
    if (state === 'failed' || state === 'expired') {
      await refundRetry(o);
      throw e;
    }
    // Landed, or still can't tell: leave it marked and reserved; checkRefunds() finishes it.
    if (state === 'pending') throw e;
  }
  await refundDone(o, left, signature, hash);
}

/**
 * Refunds whose outcome wasn't known when they were sent (the offer is marked expired with a refund
 * signature but still reserved). After the hold the transaction can no longer land, so its status is final.
 */
async function checkRefunds() {
  const rows = await query(
    `SELECT * FROM market_offers WHERE status = 'EXPIRED' AND refund_sig IS NOT NULL AND reserved_by IS NOT NULL
       AND reserved_until < UTC_TIMESTAMP() LIMIT 10`
  );
  for (const o of rows) {
    const state = await settleSignature(o.refund_sig, null, 0).catch(() => 'pending');
    if (state === 'confirmed') await refundDone(o, offerLeft(o), o.refund_sig, o.refund_sig.slice(0, 64));
    else if (state !== 'pending') await refundRetry(o);
    else {
      // Not found once the hold has passed: it never landed.
      const { value } = await getConnection().getSignatureStatuses([o.refund_sig], { searchTransactionHistory: true });
      if (!value[0]) await refundRetry(o);
    }
  }
}

/** One expired offer refunded per call. Returns true if it did work. */
export async function expireOffersTick() {
  await checkRefunds().catch((e) => console.error('[market] refund check', e.message));
  const due = await query(
    `SELECT * FROM market_offers WHERE status = 'ACTIVE' AND expires_at IS NOT NULL AND expires_at <= UTC_TIMESTAMP()
       AND (reserved_until IS NULL OR reserved_until < UTC_TIMESTAMP()) ORDER BY expires_at LIMIT 20`
  );
  const o = due.find((x) => (waitUntil.get(x.id) ?? 0) <= Date.now());
  if (!o) return false;
  try {
    await refund(o);
    waitUntil.delete(o.id);
    return true;
  } catch (e) {
    console.error('[market] expire', o.id, e.message);
    waitUntil.set(o.id, Date.now() + 2 * 60_000);
    await txLog({ userId: o.user_id, kind: 'MARKET', refId: o.id, stage: 'expire', ok: false, message: `Offer refund failed: ${e.message}`.slice(0, 500) });
    return false;
  }
}

/** Every 10 minutes: today's floor and listed count per collection. */
export async function snapshotTick() {
  if (Date.now() - lastSnapshot < 10 * 60_000) return false;
  lastSnapshot = Date.now();
  await query(
    `INSERT INTO market_daily (collection_id, day, floor_cents, listed)
     SELECT collection_id, UTC_DATE(), MIN(usd_cents), COUNT(*) FROM market_listings WHERE status = 'ACTIVE' GROUP BY collection_id
     ON DUPLICATE KEY UPDATE floor_cents = VALUES(floor_cents), listed = VALUES(listed)`
  );
  // Collections whose last listing went today: nothing listed now.
  await query(
    `UPDATE market_daily d SET floor_cents = NULL, listed = 0
     WHERE d.day = UTC_DATE() AND NOT EXISTS (SELECT 1 FROM market_listings l WHERE l.collection_id = d.collection_id AND l.status = 'ACTIVE')`
  );
  return false;
}
