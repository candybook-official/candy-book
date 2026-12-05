import { randomUUID } from 'node:crypto';
import bs58 from 'bs58';
import { PublicKey, VersionedTransaction } from '@solana/web3.js';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { query } from './db';
import { getTokenMeta } from './token-market';
import { formatTokens } from './token-math.mjs';
import { deployerKeypair, escrowKeypair } from './keys';
import { getPayouts } from './collections';
import { splitByPct } from './mint-split.mjs';
import { buildTransaction, getConnection, sendSignedTransaction, tokenProgramId, transferIx } from './solana';
import { txLog } from './tx-log';

/*
 * Protected launches: the creator's share of every mint waits in the ESCROW wallet, then goes to the
 * creator's payout wallets in two halves:
 *   1. when the mint ends (sold out, its time ran out, or the creator ended it),
 *   2. 14 days after that.
 * The deployer pays the network fees out of the creator's launch deposit (reserved at close).
 * Each payout's signature is saved before it is sent, so a retry checks it instead of paying twice.
 */

export const ESCROW_HOLD_DAYS = 14;
const ENDED = ['ENDING', 'CLOSED'];
const waitUntil = new Map(); // collection id -> time to try again after a failure

async function signatureState(signature) {
  const { value } = await getConnection().getSignatureStatuses([signature], { searchTransactionHistory: true });
  const s = value[0];
  if (!s) return 'unknown';
  if (s.err) return 'failed';
  return s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized' ? 'confirmed' : 'pending';
}

async function markReleased(c, stage, amountRaw, releaseId, signature) {
  await query("UPDATE escrow_releases SET status = 'CONFIRMED' WHERE id = ?", [releaseId]);
  if (stage === 'first') {
    await query(
      `UPDATE collections SET escrow_released_raw = escrow_released_raw + ?, escrow_stage = 'half',
         escrow_second_at = UTC_TIMESTAMP() + INTERVAL ${ESCROW_HOLD_DAYS} DAY WHERE id = ? AND escrow_stage = 'holding'`,
      [amountRaw.toString(), c.id]
    );
  } else {
    await query("UPDATE collections SET escrow_released_raw = escrow_released_raw + ?, escrow_stage = 'done' WHERE id = ? AND escrow_stage = 'half'", [amountRaw.toString(), c.id]);
  }
  const meta = await getTokenMeta().catch(() => null);
  await txLog({ kind: 'ESCROW', refId: c.id, stage, ok: true, message: `Escrow ${stage} half released${meta ? `: ${formatTokens(amountRaw, meta.decimals, 2)} $${meta.symbol}` : ''}`, details: { signature } });
}

/** Pays one half (or the rest) of a collection's escrow to its payout wallets. */
async function release(c, stage) {
  // A payout already sent for this stage: confirm it rather than sending another.
  const [prev] = await query("SELECT * FROM escrow_releases WHERE collection_id = ? AND stage = ? AND status = 'SENT' ORDER BY created_at DESC LIMIT 1", [c.id, stage]);
  if (prev) {
    const state = await signatureState(prev.signature);
    if (state === 'confirmed') return markReleased(c, stage, BigInt(prev.amount_raw), prev.id, prev.signature);
    if (state === 'pending' || Date.now() - new Date(prev.created_at).getTime() < 3 * 60_000) return; // still landing
    await query("UPDATE escrow_releases SET status = 'FAILED' WHERE id = ?", [prev.id]);
  }

  const total = BigInt(c.escrow_raw ?? 0);
  const released = BigInt(c.escrow_released_raw ?? 0);
  const amount = stage === 'first' ? total / 2n : total - released;
  if (amount <= 0n) {
    // Nothing was minted (or nothing left): just move the stage on.
    await query(
      stage === 'first'
        ? `UPDATE collections SET escrow_stage = 'half', escrow_second_at = UTC_TIMESTAMP() + INTERVAL ${ESCROW_HOLD_DAYS} DAY WHERE id = ?`
        : "UPDATE collections SET escrow_stage = 'done' WHERE id = ?",
      [c.id]
    );
    return;
  }

  const meta = await getTokenMeta();
  const mint = new PublicKey(meta.mint);
  const program = tokenProgramId(meta.tokenProgram);
  const escrow = escrowKeypair();
  const from = getAssociatedTokenAddressSync(mint, escrow.publicKey, true, program);
  const ixs = [];
  for (const part of splitByPct(amount, await getPayouts(c))) {
    ixs.push(await transferIx(from, mint, getAssociatedTokenAddressSync(mint, new PublicKey(part.wallet), true, program), escrow.publicKey, part.raw, meta.decimals, program));
  }
  const deployer = deployerKeypair();
  const built = await buildTransaction({ payer: deployer.publicKey, instructions: ixs, computeUnits: 80_000, signers: [deployer, escrow] });
  const signature = bs58.encode(VersionedTransaction.deserialize(Buffer.from(built.transaction, 'base64')).signatures[0]);
  const id = randomUUID();
  await query('INSERT INTO escrow_releases (id, collection_id, stage, amount_raw, signature) VALUES (?, ?, ?, ?, ?)', [id, c.id, stage, amount.toString(), signature]);
  await sendSignedTransaction(built.transaction, deployer.publicKey.toBase58());
  await query('UPDATE collections SET spent_lamports = spent_lamports + ? WHERE id = ?', [built.feeLamports, c.id]);
  await markReleased(c, stage, amount, id, signature);
}

/** Worker job: one escrow payout that is due. Returns true if it did work. */
export async function escrowTick() {
  const due = await query(
    `SELECT * FROM collections WHERE escrow = 1 AND (
       (escrow_stage = 'holding' AND status IN (${ENDED.map(() => '?').join(', ')}))
       OR (escrow_stage = 'half' AND escrow_second_at <= UTC_TIMESTAMP())
     ) ORDER BY updated_at LIMIT 20`,
    ENDED
  );
  const c = due.find((x) => (waitUntil.get(x.id) ?? 0) <= Date.now());
  if (!c) return false;
  const stage = c.escrow_stage === 'holding' ? 'first' : 'second';
  try {
    await release(c, stage);
    return true;
  } catch (e) {
    console.error('[escrow]', c.id, e.message);
    waitUntil.set(c.id, Date.now() + 2 * 60_000);
    await txLog({ kind: 'ESCROW', refId: c.id, stage, ok: false, message: e.message });
    return false;
  }
}
