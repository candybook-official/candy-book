import { randomUUID } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import { createAssociatedTokenAccountIdempotentInstruction, createBurnCheckedInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { query } from './db';
import { nftCard } from './nft-card';
import { getPrices } from './price';
import { getSettings } from './settings';
import { getTokenMeta } from './token-market';
import { quoteFee } from './fees';
import { splitFee } from './fee-math.mjs';
import { centsToRaw, formatTokens } from './token-math.mjs';
import { curvePriceCents, poolShare } from './curve.mjs';
import { escrowKeypair, poolKeypair, treasuryPublicKey } from './keys';
import { getCollection, getPayouts } from './collections';
import { assetById } from './das';
import { nftTransfer } from './standards/transfer';
import { buildTransaction, findByReference, getLamports, getTokenRaw, pastValidity, isWalletAddress, sendSignedTransaction, simulateTransaction, tokenProgramId, transferIx, explainTxError } from './solana';
import { messageHash } from './tx-verify';
import { isAddress } from './collection-rules.mjs';
import { txLog } from './tx-log';
import { splitByPct } from './mint-split.mjs';

/*
 * The Candybook pool (bonding-curve collections).
 *
 * Every NFT in circulation that was paid for on the curve has one row in pool_steps holding the exact
 * $CANDYBOOK the pool got for it (half the price). So:
 *   - the curve index n (how many are in circulation) = number of rows (+ purchases in flight),
 *   - buying (mint or from the pool) at price(n) adds a row with half the tokens paid,
 *   - selling to the pool pays out the newest row's tokens (minus the fee) and removes it.
 * The pool only ever pays out tokens it actually received for that NFT, so it can always pay, whatever
 * the token price does. Rows and pool NFTs are reserved while a trade is being signed (3 minutes).
 *
 * Fees are the usual 2.5% (1.5% for holders), half to the treasury and half burned: added on top when
 * buying, taken out of the payout when selling.
 */

export class PoolError extends Error {}

const HOLD_MS = 3 * 60_000; // a prepared trade must be sent back within this
// The pool has already signed a prepared trade, so it could land any time until its blockhash runs out
// (about a minute). Its pool row / NFT stays held until the trade is booked or dropped: the worker
// settles trades nobody sent back after STALE_SECONDS, well before the 10-minute hold ends.
const STALE_SECONDS = 20; // looked at after this; settled as soon as its blockhash has run out (about a minute)
const MIN_SOL = 5_000_000n; // network fee + a token account the first time

export const poolPublicKey = () => poolKeypair().publicKey;

function tokenCtx(meta) {
  const mint = new PublicKey(meta.mint);
  const program = tokenProgramId(meta.tokenProgram);
  return { mint, program, ata: (owner) => getAssociatedTokenAddressSync(mint, new PublicKey(owner), true, program) };
}

/** How many curve-paid NFTs are in circulation, counting purchases still being signed. */
export async function curveIndex(collectionId) {
  const since = new Date(Date.now() - HOLD_MS);
  const [r] = await query(
    `SELECT
       (SELECT COUNT(*) FROM pool_steps WHERE collection_id = ?) AS steps,
       (SELECT COUNT(*) FROM mints WHERE collection_id = ? AND status = 'PENDING' AND released = 0 AND pool_raw > 0 AND created_at > ?) AS minting,
       (SELECT COUNT(*) FROM pool_trades WHERE collection_id = ? AND kind = 'buy' AND status = 'PENDING' AND released = 0 AND created_at > ?) AS buying`,
    [collectionId, collectionId, since, collectionId, since]
  );
  return Number(r.steps) + Number(r.minting) + Number(r.buying);
}

/** Curve price (cents) for the next NFT bought. */
export async function curveNextCents(c) {
  return curvePriceCents(c.curve_start_cents, c.curve_step_bps, await curveIndex(c.id));
}

/** The newest pool row nobody is selling against right now: what the next sell-back pays. */
async function topStep(collectionId) {
  const [row] = await query(
    `SELECT id, pool_raw FROM pool_steps WHERE collection_id = ? AND (reserved_until IS NULL OR reserved_until < UTC_TIMESTAMP())
     ORDER BY id DESC LIMIT 1`,
    [collectionId]
  );
  return row ?? null;
}

/** For the collection page: circulation, pool NFTs, buy price and sell-back value. */
export async function poolState(c) {
  if (c.pricing !== 'curve') return null;
  const [meta, prices, settings] = await Promise.all([getTokenMeta(), getPrices().catch(() => null), getSettings()]);
  const [[counts], top] = await Promise.all([
    query(
      `SELECT (SELECT COUNT(*) FROM pool_steps WHERE collection_id = ?) AS circulating,
              (SELECT COUNT(*) FROM pool_items WHERE collection_id = ?) AS items,
              (SELECT COALESCE(SUM(pool_raw), 0) FROM pool_steps WHERE collection_id = ?) AS reserve,
              (SELECT COUNT(*) FROM pool_trades WHERE collection_id = ? AND status = 'CONFIRMED') AS trades`,
      [c.id, c.id, c.id, c.id]
    ),
    topStep(c.id),
  ]);
  const idx = await curveIndex(c.id);
  const tokenUsd = prices?.token ?? 0;
  const toUsd = (raw) => (Number(raw) / 10 ** meta.decimals) * tokenUsd;
  const sellRaw = top ? BigInt(top.pool_raw) : 0n;
  return {
    startUsd: c.curve_start_cents / 100,
    stepPct: c.curve_step_bps / 100,
    circulating: Number(counts.circulating),
    poolItems: Number(counts.items),
    trades: Number(counts.trades),
    buyUsd: curvePriceCents(c.curve_start_cents, c.curve_step_bps, idx) / 100,
    sellTokens: formatTokens(sellRaw, meta.decimals, 2),
    sellUsd: Number(toUsd(sellRaw).toFixed(2)),
    // What a seller actually receives at the standard fee (holders pay less, so get a little more).
    sellNetUsd: Number(toUsd(sellRaw - (sellRaw * BigInt(settings.feeBps)) / 10000n).toFixed(2)),
    reserveTokens: formatTokens(BigInt(counts.reserve), meta.decimals, 0),
    reserveUsd: Number(toUsd(BigInt(counts.reserve)).toFixed(2)),
  };
}

const POOL_LIST_ORDER = {
  new: 'p.acquired_at DESC',
  old: 'p.acquired_at ASC',
  rarity: 'ci.rarity_rank IS NULL, ci.rarity_rank ASC, p.acquired_at DESC',
};

/** One page of NFTs the pool is selling. opts: { sort: new | old | rarity, traits: { type: [values] } }. */
export async function poolItems(collectionId, page, limit, { sort = 'new', traits = {}, q = null } = {}) {
  const { traitWhere } = await import('./market');
  const { nameLike } = await import('./paging.mjs');
  const tw = traitWhere(traits ?? {});
  const like = nameLike(q);
  const join = 'LEFT JOIN collection_items ci ON ci.collection_id = p.collection_id AND ci.name = p.name';
  const where = ['p.collection_id = ?', ...tw.where, ...(like ? ['p.name LIKE ?'] : [])].join(' AND ');
  const args = [collectionId, ...tw.args, ...(like ? [like] : [])];
  const [[{ n }], [{ n: all }], rows] = await Promise.all([
    query(`SELECT COUNT(*) AS n FROM pool_items p ${join} WHERE ${where}`, args),
    query('SELECT COUNT(*) AS n FROM pool_items WHERE collection_id = ?', [collectionId]),
    query(
      `SELECT p.asset, p.name, p.image, ci.rarity_rank, (p.reserved_until IS NOT NULL AND p.reserved_until > UTC_TIMESTAMP()) AS busy
       FROM pool_items p ${join} WHERE ${where}
       ORDER BY ${POOL_LIST_ORDER[sort] ?? POOL_LIST_ORDER.new} LIMIT ${Number(limit)} OFFSET ${Number((page - 1) * limit)}`,
      args
    ),
  ]);
  return { total: Number(n), all: Number(all), items: rows.map((r) => ({ asset: r.asset, name: r.name, image: r.image, rank: r.rarity_rank ?? null, busy: Boolean(r.busy) })) };
}

async function loadCurveCollection(collectionId) {
  const c = await getCollection(collectionId);
  if (!c || !['LIVE', 'ENDING', 'CLOSED'].includes(c.status)) throw new PoolError('Collection not found');
  if (c.pricing !== 'curve') throw new PoolError("This collection doesn't have a pool");
  if (!c.collection_address) throw new PoolError('This collection is still being set up');
  if (c.suspended) throw new PoolError('Trading is paused: Candybook suspended this collection.');
  return c;
}

async function feeIxs({ meta, from, authority, feeRaw, feeBps }) {
  const { mint, program, ata } = tokenCtx(meta);
  const split = splitFee(feeRaw, 10000); // the fee itself: half treasury, half burn
  const ixs = [];
  if (split.treasury > 0n) ixs.push(await transferIx(from, mint, ata(treasuryPublicKey().toBase58()), authority, split.treasury, meta.decimals, program));
  if (split.burn > 0n) ixs.push(createBurnCheckedInstruction(from, mint, authority, split.burn, meta.decimals, [], program));
  return { ixs, treasury: split.treasury, burn: split.burn, feeBps };
}

async function record(trade) {
  await query(
    `INSERT INTO pool_trades (id, collection_id, user_id, wallet, kind, asset, usd_cents, price_raw, pool_raw, fee_bps, fee_raw,
       fee_treasury_raw, fee_burn_raw, holder, step_id, message_hash, reference, last_valid)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [trade.id, trade.collectionId, trade.userId, trade.wallet, trade.kind, trade.asset, trade.usdCents, trade.priceRaw.toString(), trade.poolRaw.toString(), trade.feeBps, trade.feeRaw.toString(), trade.treasuryRaw.toString(), trade.burnRaw.toString(), trade.holder ? 1 : 0, trade.stepId ?? null, trade.hash, trade.reference ?? null, trade.lastValid ?? null]
  );
}

async function release(id) {
  await query('UPDATE pool_steps SET reserved_by = NULL, reserved_until = NULL WHERE reserved_by = ?', [id]);
  await query('UPDATE pool_items SET reserved_by = NULL, reserved_until = NULL WHERE reserved_by = ?', [id]);
}

/**
 * Sell an NFT to the pool: the seller sends the NFT, the pool pays the newest pool row's tokens
 * minus the fee. The seller pays the network fee in SOL.
 */
export async function prepareSell(user, collectionId, asset) {
  const wallet = user.wallet_address;
  if (!isWalletAddress(wallet)) throw new PoolError('Sign in with a Solana wallet first');
  // NFT ids aren't wallet addresses (compressed NFT ids are off-curve), so only check the format.
  if (!isAddress(asset)) throw new PoolError('Pick an NFT');
  const c = await loadCurveCollection(collectionId);
  const nft = await assetById(asset).catch(() => null);
  if (!nft || nft.collection !== c.collection_address) throw new PoolError("That NFT isn't from this collection");
  if (nft.owner !== wallet) throw new PoolError("That NFT isn't in your wallet");
  if (nft.frozen) throw new PoolError("That NFT is locked and can't be sold");
  const [airdropped] = await query(
    'SELECT 1 FROM airdrop_items i JOIN airdrops a ON a.id = i.airdrop_id WHERE a.collection_id = ? AND i.asset = ? LIMIT 1',
    [c.id, asset]
  );
  if (airdropped) throw new PoolError("Airdropped NFTs can't be sold back to the pool: nobody paid into the pool for them. You can still list it on the marketplace.");
  if ((await getLamports(wallet)) < MIN_SOL) throw new PoolError('Add a little SOL (about 0.005) for the network fee first.');

  const id = randomUUID();
  // Reserve the newest free pool row for this sale.
  const reserved = await query(
    `UPDATE pool_steps SET reserved_by = ?, reserved_until = UTC_TIMESTAMP() + INTERVAL 10 MINUTE
     WHERE collection_id = ? AND (reserved_until IS NULL OR reserved_until < UTC_TIMESTAMP()) ORDER BY id DESC LIMIT 1`,
    [id, c.id]
  );
  if (!reserved.affectedRows) throw new PoolError('The pool has nothing to pay out right now. Try again in a moment.');
  const [step] = await query('SELECT id, pool_raw FROM pool_steps WHERE reserved_by = ?', [id]);
  try {
    const [meta, prices] = await Promise.all([getTokenMeta(), getPrices({ fresh: true })]);
    const { mint, program, ata } = tokenCtx(meta);
    const pool = poolPublicKey();
    const seller = new PublicKey(wallet);
    const grossRaw = BigInt(step.pool_raw);
    const fee = await quoteFee(seller); // live holder check
    const feeRaw = (grossRaw * BigInt(fee.feeBps)) / 10000n;
    const payoutRaw = grossRaw - feeRaw;
    const poolAta = ata(pool.toBase58());
    const sellerAta = ata(wallet);

    const move = await nftTransfer(c, { asset, nft, from: wallet, to: pool.toBase58(), payer: wallet });
    const ixs = [
      ...move.ixs,
      createAssociatedTokenAccountIdempotentInstruction(seller, sellerAta, seller, mint, program),
      await transferIx(poolAta, mint, sellerAta, pool, payoutRaw, meta.decimals, program),
    ];
    const fees = await feeIxs({ meta, from: poolAta, authority: pool, feeRaw, feeBps: fee.feeBps });
    ixs.push(...fees.ixs);

    const built = await buildTransaction({ payer: seller, instructions: ixs, computeUnits: move.computeUnits + 120_000, signers: [poolKeypair()], lookupTables: move.lookupTables, reference: true });
    const sim = await simulateTransaction(built.transaction);
    if (!sim.ok) {
      const msg = explainTxError(sim.err, sim.logs);
      await txLog({ userId: user.id, kind: 'POOL', refId: c.id, stage: 'simulate-sell', ok: false, message: msg, details: { err: sim.err, logs: sim.logs.slice(-20) } });
      throw new PoolError(msg);
    }
    const usdCents = Math.round((Number(payoutRaw) / 10 ** meta.decimals) * prices.token * 100);
    await record({ id, collectionId: c.id, userId: user.id, wallet, kind: 'sell', asset, usdCents, priceRaw: grossRaw, poolRaw: grossRaw, feeBps: fee.feeBps, feeRaw, treasuryRaw: fees.treasury, burnRaw: fees.burn, holder: fee.holder, stepId: step.id, hash: messageHash(built.transaction), reference: built.reference, lastValid: built.lastValidBlockHeight });
    const sym = `$${meta.symbol}`;
    return {
      id,
      transaction: built.transaction,
      asset,
      summary: `Sell ${nft.name || 'this NFT'} to the pool for ${formatTokens(payoutRaw, meta.decimals, 2)} ${sym} (≈ $${(usdCents / 100).toFixed(2)}, after the ${fee.feeBps / 100}% fee${fee.holder ? ', holder rate' : ''})`,
      feeBps: fee.feeBps,
      holder: fee.holder,
    };
  } catch (e) {
    await release(id);
    throw e;
  }
}

/**
 * Buy an NFT from the pool at the curve price: half to the pool (a new pool row), half to the
 * creator's payout wallets (or to escrow for a Protected launch), plus the fee. The pool sends the NFT.
 */
export async function prepareBuy(user, collectionId, asset) {
  const wallet = user.wallet_address;
  if (!isWalletAddress(wallet)) throw new PoolError('Sign in with a Solana wallet first');
  const c = await loadCurveCollection(collectionId);
  const id = randomUUID();
  // Reserve the chosen pool NFT (or the newest one).
  const reserved = await query(
    `UPDATE pool_items SET reserved_by = ?, reserved_until = UTC_TIMESTAMP() + INTERVAL 10 MINUTE
     WHERE collection_id = ? ${asset ? 'AND asset = ?' : ''} AND (reserved_until IS NULL OR reserved_until < UTC_TIMESTAMP())
     ORDER BY acquired_at DESC LIMIT 1`,
    asset ? [id, c.id, asset] : [id, c.id]
  );
  if (!reserved.affectedRows) throw new PoolError(asset ? 'Someone else is buying that one right now. Pick another.' : 'The pool has no NFTs for sale right now.');
  const [item] = await query('SELECT asset, name FROM pool_items WHERE reserved_by = ?', [id]);
  try {
    const nft = await assetById(item.asset).catch(() => null);
    if (!nft || nft.owner !== poolPublicKey().toBase58()) throw new PoolError("That NFT isn't available any more. Pick another.");

    const [meta, prices] = await Promise.all([getTokenMeta(), getPrices({ fresh: true })]);
    const { mint, program, ata } = tokenCtx(meta);
    const buyer = new PublicKey(wallet);
    const priceCents = await curveNextCents(c);
    const priceRaw = centsToRaw(priceCents, prices.token, meta.decimals);
    const fee = await quoteFee(buyer);
    const split = splitFee(priceRaw, fee.feeBps);
    const poolRaw = poolShare(priceRaw);
    const creatorRaw = priceRaw - poolRaw;
    const totalRaw = priceRaw + split.fee;

    const bal = await getTokenRaw(wallet, meta.mint, meta.tokenProgram);
    if (bal < totalRaw) {
      await release(id);
      const shortUsd = (Number(totalRaw - bal) / 10 ** meta.decimals) * prices.token;
      return { needTopUp: { cents: Math.max(100, Math.ceil(shortUsd * 100) + 1) } };
    }
    if ((await getLamports(wallet)) < MIN_SOL) throw new PoolError('Add a little SOL (about 0.005) for the network fee first.');

    const buyerAta = ata(wallet);
    const ixs = [await transferIx(buyerAta, mint, ata(poolPublicKey().toBase58()), buyer, poolRaw, meta.decimals, program)];
    if (c.escrow) {
      // Protected launch: the creator's half waits in escrow like a mint's does.
      ixs.push(await transferIx(buyerAta, mint, ata(escrowKeypair().publicKey.toBase58()), buyer, creatorRaw, meta.decimals, program));
    } else {
      for (const part of splitByPct(creatorRaw, await getPayouts(c))) {
        ixs.push(await transferIx(buyerAta, mint, ata(part.wallet), buyer, part.raw, meta.decimals, program));
      }
    }
    if (split.treasury > 0n) ixs.push(await transferIx(buyerAta, mint, ata(treasuryPublicKey().toBase58()), buyer, split.treasury, meta.decimals, program));
    if (split.burn > 0n) ixs.push(createBurnCheckedInstruction(buyerAta, mint, buyer, split.burn, meta.decimals, [], program));
    const move = await nftTransfer(c, { asset: item.asset, nft, from: poolPublicKey().toBase58(), to: wallet, payer: wallet });
    ixs.push(...move.ixs);

    const built = await buildTransaction({ payer: buyer, instructions: ixs, computeUnits: move.computeUnits + 120_000, signers: [poolKeypair()], lookupTables: move.lookupTables, reference: true });
    const sim = await simulateTransaction(built.transaction);
    if (!sim.ok) {
      const msg = explainTxError(sim.err, sim.logs);
      await txLog({ userId: user.id, kind: 'POOL', refId: c.id, stage: 'simulate-buy', ok: false, message: msg, details: { err: sim.err, logs: sim.logs.slice(-20) } });
      throw new PoolError(msg);
    }
    await record({ id, collectionId: c.id, userId: user.id, wallet, kind: 'buy', asset: item.asset, usdCents: priceCents, priceRaw, poolRaw, feeBps: fee.feeBps, feeRaw: split.fee, treasuryRaw: split.treasury, burnRaw: split.burn, holder: fee.holder, hash: messageHash(built.transaction), reference: built.reference, lastValid: built.lastValidBlockHeight });
    const sym = `$${meta.symbol}`;
    const usd = (priceCents + Math.round((priceCents * fee.feeBps) / 10000)) / 100;
    return {
      id,
      transaction: built.transaction,
      asset: item.asset,
      summary: `Buy ${item.name || 'this NFT'} from the pool for ${formatTokens(priceRaw, meta.decimals, 2)} ${sym} + ${fee.feeBps / 100}% fee${fee.holder ? ' (holder rate)' : ''} ≈ $${usd.toFixed(2)}`,
      feeBps: fee.feeBps,
      holder: fee.holder,
    };
  } catch (e) {
    await release(id);
    throw e;
  }
}

/** Marks a prepared trade failed and frees what it held (only while it's still pending). */
async function failTrade(t, msg) {
  const r = await query("UPDATE pool_trades SET status = 'FAILED', error = ? WHERE id = ? AND status = 'PENDING'", [String(msg).slice(0, 1000), t.id]);
  if (r.affectedRows) await release(t.id);
}

/** Books a pool trade that landed on chain (once, whoever gets here first: the site or the worker). */
async function confirmTrade(t, signature) {
  const r = await query("UPDATE pool_trades SET status = 'CONFIRMED', signature = ?, confirmed_at = NOW() WHERE id = ? AND status = 'PENDING'", [signature, t.id]);
  if (!r.affectedRows) return false;
  if (t.kind === 'sell') {
    // The pool paid out this row and now holds the NFT.
    await query('DELETE FROM pool_steps WHERE id = ?', [t.step_id]);
    const nft = await assetById(t.asset).catch(() => null);
    await query('INSERT IGNORE INTO pool_items (collection_id, asset, name, image) VALUES (?, ?, ?, ?)', [t.collection_id, t.asset, nft?.name ?? null, nft?.image ?? null]);
  } else {
    await query('DELETE FROM pool_items WHERE collection_id = ? AND asset = ?', [t.collection_id, t.asset]);
    await query("INSERT IGNORE INTO pool_steps (collection_id, pool_raw, source, source_id) VALUES (?, ?, 'buy', ?)", [t.collection_id, t.pool_raw, t.id]);
    // Protected launch: the creator's half went to escrow, so count it for the release.
    await query('UPDATE collections SET escrow_raw = escrow_raw + ? WHERE id = ? AND escrow = 1', [(BigInt(t.price_raw) - BigInt(t.pool_raw)).toString(), t.collection_id]);
  }
  if (BigInt(t.fee_raw) > 0n) {
    await query(
      `INSERT IGNORE INTO fee_ledger (tx_signature, kind, payer_wallet, gross_raw, fee_bps, fee_raw, treasury_raw, burn_raw, holder)
       VALUES (?, 'pool', ?, ?, ?, ?, ?, ?, ?)`,
      [signature, t.wallet, t.price_raw, t.fee_bps, t.fee_raw, t.fee_treasury_raw, t.fee_burn_raw, t.holder]
    ).catch(() => undefined);
  }
  await txLog({ userId: t.user_id, kind: 'POOL', refId: t.id, stage: `confirm-${t.kind}`, ok: true, message: `Pool ${t.kind} ${t.asset}`, details: { signature } });
  return true;
}

/** Worker: pool trades nobody sent back through the site. Look them up on chain and book or drop them. */
export async function settleStalePoolTrades() {
  const rows = await query(
    `SELECT * FROM pool_trades WHERE status = 'PENDING' AND created_at < UTC_TIMESTAMP() - INTERVAL ${STALE_SECONDS} SECOND ORDER BY created_at LIMIT 10`
  );
  for (const t of rows) {
    if (!(await pastValidity(t.last_valid, t.created_at).catch(() => false))) continue; // could still land
    const found = await findByReference(t.reference).catch(() => undefined);
    if (found === undefined) continue; // RPC trouble: next time
    if (found?.signature) await confirmTrade(t, found.signature);
    else await failTrade(t, 'Not sent');
  }
  return rows.length > 0;
}

/** Sends a signed pool trade and updates the pool's books. */
/** `card`: on a buy, also return the NFT's name and picture (for the site's celebration). */
export async function submitTrade(user, id, signed, { card = false } = {}) {
  const [t] = await query('SELECT * FROM pool_trades WHERE id = ? AND user_id = ?', [id, user.id]);
  if (!t) throw new PoolError('Not found');
  if (t.status !== 'PENDING') throw new PoolError(t.status === 'CONFIRMED' ? 'Already done' : t.error ?? 'This one failed, start again');
  if (Date.now() - new Date(t.created_at).getTime() > HOLD_MS) {
    await failTrade(t, 'Expired');
    throw new PoolError('That took too long. Start again.');
  }
  let hash;
  try {
    hash = messageHash(signed);
  } catch {
    throw new PoolError('Invalid signed transaction');
  }
  if (hash !== t.message_hash) throw new PoolError("That transaction doesn't match the one we prepared");
  let signature;
  try {
    signature = await sendSignedTransaction(signed, t.wallet);
  } catch (e) {
    await failTrade(t, e.message);
    await txLog({ userId: user.id, kind: 'POOL', refId: id, stage: `send-${t.kind}`, ok: false, message: e.message, details: { logs: e.logs?.slice?.(-20) } });
    throw new PoolError(explainTxError(e.message, e.logs ?? []));
  }
  // The pool row (with the NFT's name and picture) goes away once the buy is booked: read it first.
  const [held] = card && t.kind === 'buy' ? await query('SELECT name, image FROM pool_items WHERE collection_id = ? AND asset = ?', [t.collection_id, t.asset]).catch(() => []) : [];
  await confirmTrade(t, signature);
  if (!card || t.kind !== 'buy') return { signature, asset: t.asset };
  return { signature, asset: t.asset, nft: await nftCard(t.collection_id, t.asset, { name: held?.name, image: held?.image }) };
}

// ── sweeping the pool ──

const POOL_SWEEP_MAX = 25; // pool buys prepared at once (one wallet approval per group)
const POOL_ORDER = {
  new: 'p.acquired_at DESC',
  old: 'p.acquired_at ASC',
  rarity: 'ci.rarity_rank IS NULL, ci.rarity_rank ASC, p.acquired_at DESC',
};

/** Pool NFTs a sweep would buy: { count, sort (new|old|rarity), traits }. */
async function poolPick(c, { count, sort = 'new', traits = {} }, max = POOL_SWEEP_MAX) {
  const { ensureRarity } = await import('./rarity');
  const { traitWhere, cleanTraits } = await import('./market');
  const n = Math.min(max, Math.max(1, Math.round(Number(count) || 1)));
  if (sort === 'rarity') await ensureRarity(c).catch(() => false);
  const tw = traitWhere(cleanTraits(traits));
  const join = 'LEFT JOIN collection_items ci ON ci.collection_id = p.collection_id AND ci.name = p.name';
  const where = ['p.collection_id = ?', '(p.reserved_until IS NULL OR p.reserved_until < UTC_TIMESTAMP())', ...tw.where];
  const args = [c.id, ...tw.args];
  const [rows, [{ n: matches }]] = await Promise.all([
    query(`SELECT p.asset FROM pool_items p ${join} WHERE ${where.join(' AND ')} ORDER BY ${POOL_ORDER[sort] ?? POOL_ORDER.new} LIMIT ${n}`, args),
    query(`SELECT COUNT(*) AS n FROM pool_items p ${join} WHERE ${where.join(' AND ')}`, args),
  ]);
  return { rows, matches: Number(matches) };
}

/** USD cost (before the fee) of buying `n` NFTs from the pool now: the price steps up with each one. */
async function curveCostCents(c, n) {
  const idx = await curveIndex(c.id);
  let total = 0;
  for (let i = 0; i < n; i++) total += curvePriceCents(c.curve_start_cents, c.curve_step_bps, idx + i);
  return total;
}

/** What a pool sweep would buy (for the sweep dialog): { matches, count, totalUsd }. */
export async function poolSweepPreview(collectionId, opts) {
  const c = await loadCurveCollection(String(collectionId ?? ''));
  const { PREVIEW_MAX } = await import('./market');
  const { rows, matches } = await poolPick(c, opts, PREVIEW_MAX);
  return { matches, count: rows.length, totalUsd: rows.length ? (await curveCostCents(c, rows.length)) / 100 : 0 };
}

/**
 * Buy several NFTs from the pool at once (up to 25 per call): the newest, oldest or rarest, optionally only
 * with certain traits. Each one costs the next curve price, so the price steps up through the batch.
 * Returns { batch: [{ id, transaction, summary }], skipped }.
 */
export async function preparePoolSweep(user, collectionId, opts) {
  const wallet = user.wallet_address;
  if (!isWalletAddress(wallet)) throw new PoolError('Sign in with a Solana wallet first');
  const c = await loadCurveCollection(String(collectionId ?? ''));
  const { rows } = await poolPick(c, opts);
  if (!rows.length) throw new PoolError('No pool NFTs match those choices right now');
  // Check the whole sweep is affordable before reserving anything.
  const [meta, prices] = await Promise.all([getTokenMeta(), getPrices({ fresh: true })]);
  const fee = await quoteFee(new PublicKey(wallet));
  const cents = await curveCostCents(c, rows.length);
  const raw = centsToRaw(cents, prices.token, meta.decimals);
  const need = raw + splitFee(raw, fee.feeBps).fee;
  const bal = await getTokenRaw(wallet, meta.mint, meta.tokenProgram);
  if (bal < need) {
    const shortUsd = (Number(need - bal) / 10 ** meta.decimals) * prices.token;
    return { needTopUp: { cents: Math.max(100, Math.ceil(shortUsd * 100) + 1) } };
  }
  if ((await getLamports(wallet)) < 3_000_000n * BigInt(rows.length) + 2_000_000n) {
    throw new PoolError(`Add a little SOL first: about ${(0.003 * rows.length + 0.002).toFixed(3)} SOL covers the network fees for ${rows.length} buys.`);
  }
  const batch = [];
  const skipped = [];
  for (const r of rows) {
    try {
      const t = await prepareBuy(user, c.id, r.asset);
      if (t?.needTopUp) return { needTopUp: t.needTopUp };
      batch.push({ id: t.id, transaction: t.transaction, summary: t.summary, asset: r.asset });
    } catch (e) {
      if (!(e instanceof PoolError)) throw e;
      skipped.push(e.message);
    }
  }
  if (!batch.length) throw new PoolError(skipped[0] ?? 'Nothing could be prepared');
  return { batch, skipped };
}

/** Trait values of the NFTs the pool is selling, with counts (for the sweep dialog's filters). */
export async function poolTraits(collectionId) {
  const rows = await query(
    `SELECT it.trait_type, it.value, COUNT(*) AS n FROM pool_items p
     JOIN collection_items ci ON ci.collection_id = p.collection_id AND ci.name = p.name
     JOIN item_traits it ON it.collection_id = ci.collection_id AND it.idx = ci.idx
     WHERE p.collection_id = ? GROUP BY it.trait_type, it.value ORDER BY it.trait_type, n DESC`,
    [collectionId]
  );
  const out = {};
  for (const r of rows) (out[r.trait_type] ??= []).push({ value: r.value, count: Number(r.n) });
  return Object.entries(out).map(([trait, values]) => ({ trait, values }));
}
