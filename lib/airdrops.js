import { randomUUID } from 'node:crypto';
import { PublicKey, SystemProgram } from '@solana/web3.js';
import { query } from './db';
import { formatSol } from './token-math.mjs';
import { isWalletOrName } from './collection-rules.mjs';
import { NameError, resolveNamesInLines } from './sns';
import { deployerKeypair } from './keys';
import { deployerTxFee } from './umi';
import { buildTransaction, explainTxError, findByReference, getConnection, getLamports, sendSignedTransaction, simulateTransaction } from './solana';
import { CollectionError, getOwnedCollection } from './collections';
import { messageHash } from './tx-verify';
import { txLog } from './tx-log';

/*
 * Creator airdrops: send NFTs from the collection (unminted supply) to a list of wallets for free.
 * The creator pays every NFT's rent and network fee up front in one SOL transfer; the server mints
 * them one by one and refunds whatever is left.
 */

export const MAX_AIRDROP = 500;
const ASSET_BYTES = 420; // a Core NFT in a collection, with room for longer names/links

/** "wallet" or "wallet,count" per line. */
export function parseRecipients(text) {
  const out = [];
  const bad = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const cols = line.split(/[,;\t ]+/).map((c) => c.trim().replace(/^"|"$/g, '')).filter(Boolean);
    if (!cols[0] || /^(wallet|address)$/i.test(cols[0])) continue;
    if (!isWalletOrName(cols[0])) {
      bad.push(cols[0]);
      continue;
    }
    const count = cols[1] && /^\d+$/.test(cols[1]) ? Math.max(1, Math.min(100, Number(cols[1]))) : 1;
    for (let i = 0; i < count; i++) out.push(cols[0]);
  }
  return { wallets: out, bad };
}

async function reserved(collectionId) {
  const since = new Date(Date.now() - 3 * 60_000);
  const [m] = await query(
    "SELECT SUM(status = 'CONFIRMED' OR (status = 'PENDING' AND created_at > ?)) AS n FROM mints WHERE collection_id = ?",
    [since, collectionId]
  );
  const [a] = await query("SELECT COALESCE(SUM(total - sent), 0) AS n FROM airdrops WHERE collection_id = ? AND status = 'PAID'", [collectionId]);
  return Number(m.n ?? 0) + Number(a.n ?? 0);
}

async function quote(count) {
  const rent = BigInt(await getConnection().getMinimumBalanceForRentExemption(ASSET_BYTES));
  const fee = await deployerTxFee(300_000);
  const base = BigInt(count) * (rent + fee) + fee; // + the refund transfer
  return { rent, fee, deposit: base + base / 10n + 1_000_000n };
}

export async function prepareAirdrop(user, collectionId, text) {
  const c = await getOwnedCollection(user, collectionId);
  if (c.status !== 'LIVE') throw new CollectionError('Airdrops work while the collection is live');
  if (Number(c.guard_version) < 2) throw new CollectionError('This collection was launched before airdrops existed');
  // Bonding-curve collections can airdrop too: airdropped NFTs just can't be sold back to the pool
  // (nobody paid into it for them), see prepareSell in lib/pool.js.
  if (user.wallet_address !== c.creator_wallet) throw new CollectionError('Use the wallet that created this collection');
  let lines;
  try {
    lines = await resolveNamesInLines(text);
  } catch (e) {
    if (e instanceof NameError) throw new CollectionError(e.message);
    throw e;
  }
  const { wallets, bad } = parseRecipients(lines);
  if (bad.length) throw new CollectionError(`Not wallet addresses or .sol names: ${bad.slice(0, 3).join(', ')}${bad.length > 3 ? '…' : ''}`);
  if (!wallets.length) throw new CollectionError('Add at least one wallet');
  if (wallets.length > MAX_AIRDROP) throw new CollectionError(`Up to ${MAX_AIRDROP} NFTs per airdrop. Split the list.`);
  const left = c.supply - (await reserved(c.id));
  if (wallets.length > left) throw new CollectionError(`Only ${Math.max(0, left)} NFTs are left to airdrop`);

  const q = await quote(wallets.length);
  const sol = await getLamports(c.creator_wallet);
  if (sol < q.deposit + 5_000_000n) throw new CollectionError(`Not enough SOL. This airdrop needs ${formatSol(q.deposit + 5_000_000n)} SOL; your wallet has ${formatSol(sol)}.`);
  const payer = new PublicKey(c.creator_wallet);
  const built = await buildTransaction({
    payer,
    instructions: [SystemProgram.transfer({ fromPubkey: payer, toPubkey: deployerKeypair().publicKey, lamports: q.deposit })],
    computeUnits: 20_000,
    reference: true,
  });
  const sim = await simulateTransaction(built.transaction);
  if (!sim.ok) throw new CollectionError(explainTxError(sim.err, sim.logs));

  const id = randomUUID();
  await query(
    'INSERT INTO airdrops (id, collection_id, user_id, wallet, total, deposit_lamports, message_hash, reference) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, c.id, user.id, c.creator_wallet, wallets.length, q.deposit.toString(), messageHash(built.transaction), built.reference]
  );
  for (let i = 0; i < wallets.length; i += 500) {
    const chunk = wallets.slice(i, i + 500);
    await query(`INSERT INTO airdrop_items (airdrop_id, idx, wallet) VALUES ${chunk.map(() => '(?, ?, ?)').join(', ')}`, chunk.flatMap((w, j) => [id, i + j, w]));
  }
  return {
    id,
    transaction: built.transaction,
    summary: `Airdrop ${wallets.length} NFT${wallets.length === 1 ? '' : 's'} to ${new Set(wallets).size} wallet${new Set(wallets).size === 1 ? '' : 's'}: ${formatSol(q.deposit)} SOL for rent and network fees (unused SOL comes back)`,
  };
}

export async function submitAirdrop(user, id, signed) {
  const [a] = await query('SELECT * FROM airdrops WHERE id = ? AND user_id = ?', [id, user.id]);
  if (!a) throw new CollectionError('Not found');
  if (a.status !== 'PENDING') throw new CollectionError(a.status === 'FAILED' ? a.error ?? 'This one failed, start again' : 'Already paid');
  if (Date.now() - new Date(a.created_at).getTime() > 3 * 60_000) {
    await query("UPDATE airdrops SET status = 'FAILED', error = 'Expired' WHERE id = ? AND status = 'PENDING'", [id]);
    throw new CollectionError('That took too long. Start again.');
  }
  let hash;
  try {
    hash = messageHash(signed);
  } catch {
    throw new CollectionError('Invalid signed transaction');
  }
  if (hash !== a.message_hash) throw new CollectionError("That transaction doesn't match the one we prepared");
  let signature;
  try {
    signature = await sendSignedTransaction(signed, a.wallet);
  } catch (e) {
    await query("UPDATE airdrops SET status = 'FAILED', error = ? WHERE id = ? AND status = 'PENDING'", [String(e.message).slice(0, 1000), id]);
    throw new CollectionError(e.message);
  }
  await confirmAirdropPayment(a, signature);
  return signature;
}

/** Books an airdrop payment that landed (once, whoever gets here first: the site or the worker). */
async function confirmAirdropPayment(a, signature) {
  const r = await query("UPDATE airdrops SET status = 'PAID', signature = ? WHERE id = ? AND status = 'PENDING'", [signature, a.id]);
  if (r.affectedRows) await txLog({ userId: a.user_id, kind: 'AIRDROP', refId: a.id, stage: 'paid', ok: true, message: `Airdrop of ${a.total} paid`, details: { signature } });
}

/** Worker: airdrop payments signed but never sent back through the site. Find them on chain, or drop them. */
export async function settleStaleAirdropPayments() {
  const rows = await query("SELECT * FROM airdrops WHERE status = 'PENDING' AND created_at < UTC_TIMESTAMP() - INTERVAL 150 SECOND ORDER BY created_at LIMIT 10");
  for (const a of rows) {
    const found = await findByReference(a.reference).catch(() => undefined);
    if (found === undefined) continue;
    if (found?.signature) await confirmAirdropPayment(a, found.signature);
    else await query("UPDATE airdrops SET status = 'FAILED', error = 'Not sent' WHERE id = ? AND status = 'PENDING'", [a.id]);
  }
  return rows.length > 0;
}

/** One page of past airdrops, newest first. Returns { airdrops, total }. */
export async function listAirdrops(user, collectionId, page = 1, limit = 10) {
  const c = await getOwnedCollection(user, collectionId);
  const [{ n }] = await query("SELECT COUNT(*) AS n FROM airdrops WHERE collection_id = ? AND status <> 'PENDING'", [c.id]);
  const rows = await query(
    `SELECT id, status, total, sent, refund_lamports, refund_signature, error, created_at FROM airdrops WHERE collection_id = ? AND status <> 'PENDING'
     ORDER BY created_at DESC LIMIT ${Number(limit)} OFFSET ${Number((page - 1) * limit)}`,
    [c.id]
  );
  const airdrops = rows.map((r) => ({ id: r.id, status: r.status, total: r.total, sent: r.sent, refundLamports: r.refund_lamports?.toString() ?? null, refundSignature: r.refund_signature, error: r.status === 'FAILED' ? r.error : null, createdAt: r.created_at }));
  return { airdrops, total: Number(n) };
}
