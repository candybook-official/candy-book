import { randomUUID } from 'node:crypto';
import { PublicKey, SystemProgram } from '@solana/web3.js';
import { createAssociatedTokenAccountIdempotentInstruction, createBurnCheckedInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { query } from './db';
import { nftCard } from './nft-card';
import { getPrices } from './price';
import { getTokenMeta } from './token-market';
import { quoteFee } from './fees';
import { splitFee } from './fee-math.mjs';
import { centsToRaw, formatTokens } from './token-math.mjs';
import { deployerKeypair, marketKeypair, treasuryPublicKey } from './keys';
import { getPayouts } from './collections';
import { assetView, rawAsset } from './das';
import { ensureExternal } from './external';
import { ExternalError, classify, externalRoyalty } from './standards/external';
import { marketLookupTable } from './market-lut';
import { nftTransfer } from './standards/transfer';
import { buildTransaction, explainTxError, findByReference, getConnection, getLamports, pastValidity, getTokenRaw, isWalletAddress, sendSignedTransaction, simulateTransaction, tokenProgramId, transferIx } from './solana';
import { messageHash } from './tx-verify';
import { isAddress } from './collection-rules.mjs';
import { splitByPct } from './mint-split.mjs';
import { poolState } from './pool';
import { txLog } from './tx-log';
import { ensureRarity, rankOf } from './rarity';
import { walletNfts } from './nfts';
import { nameLike } from './paging.mjs';
import { auctionOf, auctionView, myAuctions, onAuctionTrade } from './auctions';

/*
 * The Candybook marketplace. The MARKET wallet holds listed NFTs and the $CANDYBOOK locked in offers,
 * and co-signs every sale, cancel and accept; users always pay the network fee.
 *
 *   list          seller sends the NFT to MARKET; price is in USD
 *   delist        MARKET sends it back
 *   buy           buyer pays the USD price in $CANDYBOOK (+ fee): royalty to the creator, the rest to the seller;
 *                 MARKET sends the NFT to the buyer
 *   offer         offerer locks a token amount (+ fee) with MARKET, on one NFT or on the whole collection
 *   cancel_offer  MARKET returns the locked tokens
 *   accept        the owner sends the NFT (or MARKET does, if it's listed) and MARKET pays the offer:
 *                 royalty to the creator, the fee, the rest to the seller
 *
 * Fees work like mints and the pool: the buyer (or offerer) pays the 2.5% / 1.5% fee on top, half to the
 * treasury and half burned. Royalties are always paid. Listings and offers being worked on are reserved
 * for 3 minutes so two people can't act on the same one at once.
 */

export class MarketError extends Error {}

const HOLD_MS = 3 * 60_000;
const MIN_SOL = 5_000_000n; // network fee + a token account the first time
const MIN_CENTS = 50;
const MAX_CENTS = 100_000_000; // $1,000,000
const LIVE = ['LIVE', 'ENDING', 'CLOSED', 'EXTERNAL']; // EXTERNAL: third-party collections (marketplace only)
export const PAUSED = 'Trading is paused: Candybook suspended this collection. You can still cancel your listings and offers.';

export const marketPublicKey = () => marketKeypair().publicKey;

export function tokenCtx(meta) {
  const mint = new PublicKey(meta.mint);
  const program = tokenProgramId(meta.tokenProgram);
  return { mint, program, ata: (owner) => getAssociatedTokenAddressSync(mint, new PublicKey(owner), true, program) };
}

export function parseCents(v) {
  const usd = Number(v);
  if (!Number.isFinite(usd)) throw new MarketError('Enter a price in USD');
  const cents = Math.round(usd * 100);
  if (cents < MIN_CENTS) throw new MarketError('The lowest price is $0.50');
  if (cents > MAX_CENTS) throw new MarketError('The highest price is $1,000,000');
  return cents;
}

export const usdText = (cents) => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

async function collectionByAddress(address) {
  if (!address) return null;
  const [c] = await query(`SELECT * FROM collections WHERE collection_address = ? AND status IN ('LIVE', 'ENDING', 'CLOSED', 'EXTERNAL') ORDER BY external ASC LIMIT 1`, [address]);
  return c ?? null;
}

export async function collectionById(id) {
  const [c] = await query('SELECT * FROM collections WHERE id = ?', [id]);
  if (!c || !LIVE.includes(c.status)) throw new MarketError('Collection not found');
  return c;
}

/**
 * A third-party collection's marketplace row for an NFT's index entry (made on first use), with
 * ExternalError turned into a MarketError the user can read.
 */
async function externalCollection(raw) {
  try {
    return await ensureExternal(raw);
  } catch (e) {
    if (e instanceof ExternalError) throw new MarketError(e.message);
    throw e;
  }
}

/**
 * The NFT from the index and its collection: a Candybook launch, or any other verified collection
 * (a third-party collection, set up the first time one of its NFTs is traded).
 */
export async function loadNft(asset) {
  if (!isAddress(asset)) throw new MarketError('Pick an NFT');
  const raw = await rawAsset(asset).catch(() => null);
  if (!raw) throw new MarketError("Couldn't find that NFT. Try again in a moment.");
  const nft = assetView(raw);
  const c = (await collectionByAddress(nft.collection)) ?? (await externalCollection(raw));
  if (c.suspended) throw new MarketError(PAUSED);
  // Third-party NFTs: "locked" depends on the standard (programmable NFTs always sit in a frozen account).
  if (Number(c.external)) nft.frozen = classify(raw).frozen;
  return { nft, c };
}

/**
 * The royalty a sale of `asset` pays: { bps, payouts: [{ wallet, pct }] }. Candybook launches use the
 * collection's royalty and payout wallets; third-party NFTs use what's on chain for that NFT.
 */
export async function royaltyOf(c, asset) {
  if (!Number(c.external)) return { bps: Number(c.royalty_bps), payouts: await getPayouts(c) };
  try {
    return await externalRoyalty(asset);
  } catch (e) {
    if (e instanceof ExternalError) throw new MarketError(e.message);
    throw new MarketError("Couldn't read this NFT's royalty. Try again in a moment.");
  }
}

export function needWallet(user) {
  if (!isWalletAddress(user.wallet_address)) throw new MarketError('Sign in with a Solana wallet first');
  return user.wallet_address;
}

export async function needSol(wallet) {
  if ((await getLamports(wallet)) < MIN_SOL) throw new MarketError('Add a little SOL (about 0.005) for the network fee first.');
}

/*
 * A prepared trade holds its listing / offer until it's booked or dropped. The market wallet has
 * already signed it, so it could land any time until its blockhash runs out (about a minute); the
 * worker settles trades nobody sent back after STALE_SECONDS, well before the hold ends.
 */
const STALE_SECONDS = 20; // looked at after this; settled as soon as its blockhash has run out (about a minute)

/** Reserves one row of `table` for trade `id`. */
export async function reserve(table, rowId, id, extraWhere = '') {
  const r = await query(
    `UPDATE ${table} SET reserved_by = ?, reserved_until = UTC_TIMESTAMP() + INTERVAL 10 MINUTE
     WHERE id = ? ${extraWhere} AND (reserved_until IS NULL OR reserved_until < UTC_TIMESTAMP())`,
    [id, rowId]
  );
  return r.affectedRows > 0;
}

export async function release(id) {
  await query('UPDATE market_auctions SET reserved_by = NULL, reserved_until = NULL WHERE reserved_by = ?', [id]);
  await query('UPDATE market_listings SET reserved_by = NULL, reserved_until = NULL WHERE reserved_by = ?', [id]);
  await query('UPDATE market_offers SET reserved_by = NULL, reserved_until = NULL WHERE reserved_by = ?', [id]);
}

/** Which of these accounts exist on chain (base58 set). */
async function existingAccounts(keys) {
  if (!keys.length) return new Set();
  const infos = await getConnection().getMultipleAccountsInfo(keys, 'confirmed');
  return new Set(keys.filter((_, i) => infos[i]).map((k) => k.toBase58()));
}

/**
 * Creates `owner`'s token account for the token if it's missing. With `lean` (third-party NFTs, whose
 * transfers need many accounts) nothing is added when the account already exists, which keeps the
 * owner's wallet out of the transaction and saves room.
 */
export async function ensureAtaIxs(payer, owner, meta, lean, known = null) {
  const { mint, program, ata } = tokenCtx(meta);
  const dest = ata(owner);
  if (lean && (known ?? (await existingAccounts([dest]))).has(dest.toBase58())) return [];
  return [createAssociatedTokenAccountIdempotentInstruction(payer, dest, new PublicKey(owner), mint, program)];
}

/** Royalty instructions: `roy.bps` of `priceRaw`, split over `roy.payouts` (from royaltyOf). */
export async function royaltyIxs(roy, { from, authority, payer, priceRaw, meta, lean = false }) {
  const { mint, program, ata } = tokenCtx(meta);
  const royaltyRaw = roy.payouts.length ? (priceRaw * BigInt(roy.bps)) / 10000n : 0n;
  const ixs = [];
  const to = {}; // wallet -> raw, so a summary can say when the royalty comes back to the seller
  if (royaltyRaw > 0n) {
    const parts = splitByPct(royaltyRaw, roy.payouts).filter((p) => p.raw > 0n);
    const known = lean ? await existingAccounts(parts.map((p) => ata(p.wallet))) : null;
    for (const part of parts) {
      to[part.wallet] = (to[part.wallet] ?? 0n) + part.raw;
      const dest = ata(part.wallet);
      ixs.push(...(await ensureAtaIxs(payer, part.wallet, meta, lean, known)));
      ixs.push(await transferIx(from, mint, dest, authority, part.raw, meta.decimals, program));
    }
  }
  return { ixs, royaltyRaw, to };
}

export async function feeIxs({ meta, from, authority, treasuryRaw, burnRaw }) {
  const { mint, program, ata } = tokenCtx(meta);
  const ixs = [];
  if (treasuryRaw > 0n) ixs.push(await transferIx(from, mint, ata(treasuryPublicKey().toBase58()), authority, treasuryRaw, meta.decimals, program));
  if (burnRaw > 0n) ixs.push(createBurnCheckedInstruction(from, mint, authority, burnRaw, meta.decimals, [], program));
  return ixs;
}

/** Builds, simulates and records one trade; returns what the wallet needs to sign. */
export async function finish({ user, c, trade, payer, ixs, computeUnits, signers = [], lookupTables = [], summary, onError }) {
  // Solana's limit for one transaction. (Serializing doesn't enforce it, so check it here.)
  const MAX_TX_BYTES = 1232;
  const tooBig = (e) => /too large|overrun|encoding|RangeError/i.test(String(e?.message ?? e));
  // Big trades (programmable / compressed NFTs with several royalty wallets) may not fit: then try the
  // marketplace lookup table, which shrinks the shared accounts to 1 byte each, and last without the
  // tracking reference (a trade sent through the site is booked without it).
  const attempts = [
    { lut: false, reference: true },
    { lut: true, reference: true },
    { lut: true, reference: false },
  ];
  let built = null;
  let failure = null;
  for (const a of attempts) {
    try {
      const tables = a.lut ? [...lookupTables, await marketLookupTable()] : lookupTables;
      const b = await buildTransaction({ payer: new PublicKey(payer), instructions: ixs, computeUnits, signers, lookupTables: tables, reference: a.reference });
      const bytes = Buffer.from(b.transaction, 'base64').length;
      if (bytes <= MAX_TX_BYTES) {
        built = b;
        break;
      }
      failure = new Error(`Transaction too large: ${bytes} bytes`);
    } catch (e) {
      failure = e;
      if (!tooBig(e)) break;
    }
  }
  if (!built) {
    await onError?.();
    await txLog({ userId: user.id, kind: 'MARKET', refId: c.id, stage: `build-${trade.kind}`, ok: false, message: String(failure?.message ?? failure) });
    throw new MarketError(tooBig(failure) ? "This NFT needs a bigger transaction than Solana allows, so it can't be traded here." : "Couldn't build the transaction. Try again.");
  }
  const sim = await simulateTransaction(built.transaction);
  if (!sim.ok) {
    await onError?.();
    const msg = explainTxError(sim.err, sim.logs);
    await txLog({ userId: user.id, kind: 'MARKET', refId: c.id, stage: `simulate-${trade.kind}`, ok: false, message: msg, details: { err: sim.err, logs: sim.logs.slice(-20) } });
    throw new MarketError(msg);
  }
  await query(
    `INSERT INTO market_trades (id, kind, collection_id, listing_id, offer_id, asset, user_id, wallet, counterparty, usd_cents, price_raw,
       royalty_raw, fee_bps, fee_raw, fee_treasury_raw, fee_burn_raw, holder, message_hash, reference, last_valid, auction_id, bid_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      trade.id,
      trade.kind,
      c.id,
      trade.listingId ?? null,
      trade.offerId ?? null,
      trade.asset ?? null,
      user.id,
      payer,
      trade.counterparty ?? null,
      trade.usdCents ?? 0,
      (trade.priceRaw ?? 0n).toString(),
      (trade.royaltyRaw ?? 0n).toString(),
      trade.feeBps ?? 0,
      (trade.feeRaw ?? 0n).toString(),
      (trade.treasuryRaw ?? 0n).toString(),
      (trade.burnRaw ?? 0n).toString(),
      trade.holder ? 1 : 0,
      messageHash(built.transaction),
      built.reference,
      built.lastValidBlockHeight ?? null,
      trade.auctionId ?? null,
      trade.bidId ?? null,
    ]
  );
  return { id: trade.id, transaction: built.transaction, summary, asset: trade.asset ?? null };
}

// ── list / change price / delist ──

export async function prepareList(user, { asset, usd }) {
  const wallet = needWallet(user);
  const cents = parseCents(usd);
  const { nft, c } = await loadNft(asset);
  if (await auctionOf(asset)) throw new MarketError('That NFT is in an auction');
  if (nft.owner === marketPublicKey().toBase58()) throw new MarketError('That NFT is already listed');
  if (nft.owner !== wallet) throw new MarketError("That NFT isn't in your wallet");
  if (nft.frozen) throw new MarketError("That NFT is locked and can't be listed");
  await needSol(wallet);
  const id = randomUUID();
  const move = await nftTransfer(c, { asset, from: wallet, to: marketPublicKey().toBase58(), payer: wallet });
  await query(
    'INSERT INTO market_listings (id, collection_id, asset, seller_user_id, seller_wallet, usd_cents, name, image) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, c.id, asset, user.id, wallet, cents, (nft.name || '').slice(0, 64), nft.image ? String(nft.image).slice(0, 500) : null]
  );
  const royalty = (await royaltyOf(c, asset).catch(() => ({ bps: Number(c.royalty_bps) }))).bps / 100;
  return finish({
    onError: () => query("UPDATE market_listings SET status = 'FAILED' WHERE id = ? AND status = 'PENDING'", [id]),
    user,
    c,
    trade: { id: randomUUID(), kind: 'list', listingId: id, asset, usdCents: cents },
    payer: wallet,
    ixs: move.ixs,
    computeUnits: move.computeUnits + 20_000,
    lookupTables: move.lookupTables,
    summary: `List ${nft.name || 'this NFT'} for ${usdText(cents)}. It waits in the Candybook market wallet until it sells or you cancel. When it sells you get ${usdText(cents)} in $CANDYBOOK at the price then${royalty ? `, minus the ${royalty}% creator royalty` : ''}.`,
  });
}

/** New price for an active listing (no transaction needed: the NFT is already with the market). */
export async function changePrice(user, listingId, usd) {
  const cents = parseCents(usd);
  const r = await query(
    `UPDATE market_listings SET usd_cents = ? WHERE id = ? AND seller_user_id = ? AND seller_wallet = ? AND status = 'ACTIVE'
       AND (reserved_until IS NULL OR reserved_until < UTC_TIMESTAMP())`,
    [cents, listingId, user.id, needWallet(user)]
  );
  if (!r.affectedRows) throw new MarketError("That listing can't be changed right now");
  return { ok: true, usdCents: cents };
}

async function activeListing(listingId) {
  const [l] = await query("SELECT * FROM market_listings WHERE id = ? AND status = 'ACTIVE'", [listingId]);
  if (!l) throw new MarketError('That listing is gone');
  return l;
}

export async function prepareDelist(user, listingId) {
  const wallet = needWallet(user);
  const l = await activeListing(listingId);
  if (Number(l.seller_user_id) !== Number(user.id) || l.seller_wallet !== wallet) throw new MarketError("That isn't your listing");
  const c = await collectionById(l.collection_id);
  await needSol(wallet);
  const id = randomUUID();
  if (!(await reserve('market_listings', l.id, id, "AND status = 'ACTIVE'"))) throw new MarketError('Someone is buying it right now. Try again in a few minutes.');
  try {
    const move = await nftTransfer(c, { asset: l.asset, from: marketPublicKey().toBase58(), to: l.seller_wallet, payer: wallet });
    return await finish({
      user,
      c,
      trade: { id, kind: 'delist', listingId: l.id, asset: l.asset },
      payer: wallet,
      ixs: move.ixs,
      computeUnits: move.computeUnits + 20_000,
      signers: [marketKeypair()],
      lookupTables: move.lookupTables,
      summary: `Cancel your listing of ${l.name || 'this NFT'}. It comes back to your wallet.`,
    });
  } catch (e) {
    await release(id);
    throw e;
  }
}

// ── buy a listing ──

export async function prepareBuy(user, listingId) {
  const wallet = needWallet(user);
  const l = await activeListing(listingId);
  if (l.seller_wallet === wallet) throw new MarketError("That's your own listing");
  const c = await collectionById(l.collection_id);
  if (c.suspended) throw new MarketError(PAUSED);
  const id = randomUUID();
  if (!(await reserve('market_listings', l.id, id, "AND status = 'ACTIVE'"))) throw new MarketError('Someone else is buying it right now. Try again in a few minutes.');
  try {
    const [meta, prices] = await Promise.all([getTokenMeta(), getPrices({ fresh: true })]);
    const { mint, program, ata } = tokenCtx(meta);
    const buyer = new PublicKey(wallet);
    const priceRaw = centsToRaw(l.usd_cents, prices.token, meta.decimals);
    const fee = await quoteFee(buyer);
    const split = splitFee(priceRaw, fee.feeBps);
    const bal = await getTokenRaw(wallet, meta.mint, meta.tokenProgram);
    if (bal < priceRaw + split.fee) {
      await release(id);
      const shortUsd = (Number(priceRaw + split.fee - bal) / 10 ** meta.decimals) * prices.token;
      return { needTopUp: { cents: Math.max(100, Math.ceil(shortUsd * 100) + 1) } };
    }
    await needSol(wallet);
    const buyerAta = ata(wallet);
    const lean = Boolean(Number(c.external));
    const roy = await royaltyOf(c, l.asset);
    const royalty = await royaltyIxs(roy, { from: buyerAta, authority: buyer, payer: buyer, priceRaw, meta, lean });
    const sellerRaw = priceRaw - royalty.royaltyRaw;
    const sellerAta = ata(l.seller_wallet);
    const ixs = [
      ...(await ensureAtaIxs(buyer, l.seller_wallet, meta, lean)),
      await transferIx(buyerAta, mint, sellerAta, buyer, sellerRaw, meta.decimals, program),
      ...royalty.ixs,
      ...(await feeIxs({ meta, from: buyerAta, authority: buyer, treasuryRaw: split.treasury, burnRaw: split.burn })),
    ];
    const move = await nftTransfer(c, { asset: l.asset, from: marketPublicKey().toBase58(), to: wallet, payer: wallet, rentTo: l.seller_wallet });
    ixs.push(...move.ixs);
    const usd = (l.usd_cents + Math.round((l.usd_cents * fee.feeBps) / 10000)) / 100;
    return await finish({
      user,
      c,
      trade: { id, kind: 'buy', listingId: l.id, asset: l.asset, counterparty: l.seller_wallet, usdCents: l.usd_cents, priceRaw, royaltyRaw: royalty.royaltyRaw, feeBps: fee.feeBps, feeRaw: split.fee, treasuryRaw: split.treasury, burnRaw: split.burn, holder: fee.holder },
      payer: wallet,
      ixs,
      computeUnits: move.computeUnits + 160_000,
      signers: [marketKeypair()],
      lookupTables: move.lookupTables,
      summary: `Buy ${l.name || 'this NFT'} for ${formatTokens(priceRaw, meta.decimals, 2)} $${meta.symbol} + ${fee.feeBps / 100}% fee${fee.holder ? ' (holder rate)' : ''} ≈ $${usd.toFixed(2)}${royalty.royaltyRaw > 0n ? `. ${roy.bps / 100}% of the price goes to the creator.` : ''}`,
    });
  } catch (e) {
    await release(id);
    throw e;
  }
}

// ── sweep and bulk list (several transactions, signed one after another) ──

const MAX_BATCH = 25; // transactions prepared at once (bigger runs come in groups of this, approved with one wallet prompt each)
export const PREVIEW_MAX = 1_000_000; // what a sweep preview or buy-floor quote can count and price

/** Buy the cheapest `count` listings of a collection (not your own), optionally up to `maxUsd` each. */
// Sweep orders: which listings a sweep buys first.
const SWEEP_ORDER = {
  price: 'l.usd_cents ASC, l.created_at ASC',
  rarity: 'ci.rarity_rank IS NULL, ci.rarity_rank ASC, l.usd_cents ASC',
  new: 'l.created_at DESC',
};

/** The listings a sweep would buy: { collectionId, count, maxUsd, sort, traits }. Shared by the preview and the sweep. */
async function sweepPick(c, wallet, { count, maxUsd, sort = 'price', traits = {} }, max = MAX_BATCH) {
  const n = Math.min(max, Math.max(1, Math.round(Number(count) || 1)));
  const capCents = maxUsd != null && maxUsd !== '' && Number(maxUsd) > 0 ? Math.round(Number(maxUsd) * 100) : null;
  if (sort === 'rarity') await ensureRarity(c).catch(() => false);
  const tw = traitWhere(cleanTraits(traits));
  const where = [
    "l.collection_id = ? AND l.status = 'ACTIVE'",
    ...(wallet ? ['l.seller_wallet <> ?'] : []),
    '(l.reserved_until IS NULL OR l.reserved_until < UTC_TIMESTAMP())',
    ...(capCents ? ['l.usd_cents <= ?'] : []),
    ...tw.where,
  ];
  const args = [c.id, ...(wallet ? [wallet] : []), ...(capCents ? [capCents] : []), ...tw.args];
  const join = 'LEFT JOIN collection_items ci ON ci.collection_id = l.collection_id AND ci.name = l.name';
  const [rows, [{ n: matches }]] = await Promise.all([
    query(`SELECT l.id, l.usd_cents FROM market_listings l ${join} WHERE ${where.join(' AND ')} ORDER BY ${SWEEP_ORDER[sort] ?? SWEEP_ORDER.price} LIMIT ${n}`, args),
    query(`SELECT COUNT(*) AS n FROM market_listings l ${join} WHERE ${where.join(' AND ')}`, args),
  ]);
  return { rows, matches: Number(matches), capCents };
}

/** What a sweep with these options would buy (for the sweep dialog): { matches, count, totalUsd }. */
export async function sweepPreview(user, opts) {
  const c = await collectionById(String(opts.collectionId ?? ''));
  const { rows, matches } = await sweepPick(c, user?.wallet_address ?? null, opts, PREVIEW_MAX);
  return { matches, count: rows.length, totalUsd: rows.reduce((a, r) => a + r.usd_cents, 0) / 100 };
}

/**
 * Buy several listings at once (up to 25 per call): the cheapest, the rarest or the newest, optionally only
 * those with certain traits and under a price.
 */
export async function prepareSweep(user, { collectionId, count, maxUsd, sort = 'price', traits = {} }) {
  const wallet = needWallet(user);
  const c = await collectionById(String(collectionId ?? ''));
  if (c.suspended) throw new MarketError(PAUSED);
  const { rows, capCents } = await sweepPick(c, wallet, { count, maxUsd, sort, traits });
  if (!rows.length) throw new MarketError(capCents ? 'Nothing listed matches those choices at or under that price' : 'Nothing listed matches those choices right now');
  return buyRows(user, wallet, rows);
}

/**
 * Buy the listings you picked (the cart), up to 25 at once: { listingIds }. Ones that sold, were
 * delisted or are your own are left out.
 */
export async function prepareBuySet(user, { listingIds }) {
  const wallet = needWallet(user);
  const ids = [...new Set((Array.isArray(listingIds) ? listingIds : []).map((x) => String(x ?? '').slice(0, 36)).filter(Boolean))].slice(0, MAX_BATCH);
  if (!ids.length) throw new MarketError('Pick the NFTs to buy');
  const rows = await query(
    `SELECT l.id, l.usd_cents, l.collection_id FROM market_listings l
     WHERE l.id IN (${ids.map(() => '?').join(', ')}) AND l.status = 'ACTIVE' AND l.seller_wallet <> ?
       AND (l.reserved_until IS NULL OR l.reserved_until < UTC_TIMESTAMP())`,
    [...ids, wallet]
  );
  if (!rows.length) throw new MarketError('Those NFTs were sold or delisted. Pick others.');
  for (const cid of new Set(rows.map((r) => r.collection_id))) {
    if ((await collectionById(cid)).suspended) throw new MarketError(PAUSED);
  }
  const out = await buyRows(user, wallet, rows);
  const gone = ids.length - rows.length;
  if (gone && out.batch) out.skipped = [...(out.skipped ?? []), `${gone} sold, delisted or held by another buyer`];
  return out;
}

/** Checks the buyer can pay for every listing in `rows`, then prepares a buy for each. */
async function buyRows(user, wallet, rows) {
  // Check the whole set is affordable before reserving anything.
  const [meta, prices] = await Promise.all([getTokenMeta(), getPrices({ fresh: true })]);
  const fee = await quoteFee(new PublicKey(wallet));
  let need = 0n;
  for (const r of rows) {
    const raw = centsToRaw(r.usd_cents, prices.token, meta.decimals);
    need += raw + splitFee(raw, fee.feeBps).fee;
  }
  const bal = await getTokenRaw(wallet, meta.mint, meta.tokenProgram);
  if (bal < need) {
    const shortUsd = (Number(need - bal) / 10 ** meta.decimals) * prices.token;
    return { needTopUp: { cents: Math.max(100, Math.ceil(shortUsd * 100) + 1) } };
  }
  if ((await getLamports(wallet)) < 3_000_000n * BigInt(rows.length) + 2_000_000n) {
    throw new MarketError(`Add a little SOL first: about ${(0.003 * rows.length + 0.002).toFixed(3)} SOL covers the network fees for ${rows.length} buys.`);
  }
  return runBatch(rows.map((r) => () => prepareBuy(user, r.id)));
}

/** List several of your NFTs at once: items [{ asset, usd }]. */
export async function prepareBulkList(user, { items }) {
  needWallet(user);
  const list = (Array.isArray(items) ? items : []).slice(0, MAX_BATCH);
  if (!list.length) throw new MarketError('Pick the NFTs to list');
  return runBatch(list.map((it) => () => prepareList(user, { asset: String(it?.asset ?? '').slice(0, 64), usd: it?.usd })));
}

/** Prepares each transaction in turn; ones that can't be prepared are skipped with their reason. */
async function runBatch(makers) {
  const batch = [];
  const skipped = [];
  for (const make of makers) {
    try {
      const r = await make();
      if (r?.needTopUp) return { needTopUp: r.needTopUp };
      batch.push({ id: r.id, transaction: r.transaction, summary: r.summary, asset: r.asset });
    } catch (e) {
      if (!(e instanceof MarketError)) throw e;
      skipped.push(e.message);
    }
  }
  if (!batch.length) throw new MarketError(skipped[0] ?? 'Nothing could be prepared');
  return { batch, skipped };
}

// ── offers ──

/** Offer on one NFT (`asset`) or on a whole collection (`collectionId`, no asset). Locks the tokens with the market. */
const OFFER_DAYS = [1, 7, 30];
// A collection offer can ask for as many NFTs as the collection has (third-party ones without a known size: this many).
const MAX_QTY_UNKNOWN = 1_000_000;

// ── trait offers ──

/** An offer's trait filter ({ type: [values] }) or null. */
export function offerTraits(o) {
  if (!o?.traits) return null;
  try {
    const t = typeof o.traits === 'string' ? JSON.parse(o.traits) : o.traits;
    return t && typeof t === 'object' && Object.keys(t).length ? t : null;
  } catch {
    return null;
  }
}

/** "Background: Gold or Pink, Hat: Crown" */
export const traitText = (t) =>
  Object.entries(t)
    .map(([k, vs]) => `${k}: ${vs.join(' or ')}`)
    .join(', ');

/** An NFT's traits from Candybook's item list (by its name): { type: Set(values) }. */
async function itemTraits(c, name) {
  if (!name) return {};
  const rows = await query(
    `SELECT it.trait_type, it.value FROM collection_items ci JOIN item_traits it ON it.collection_id = ci.collection_id AND it.idx = ci.idx
     WHERE ci.collection_id = ? AND ci.name = ?`,
    [c.id, name]
  );
  const out = {};
  for (const r of rows) (out[r.trait_type] ??= new Set()).add(String(r.value));
  return out;
}

/** Every trait type in the filter has one of its values (values of one type are OR, types are AND). */
const traitsMatch = (have, wanted) => Object.entries(wanted).every(([t, vs]) => vs.some((v) => have[t]?.has(String(v))));

/**
 * Trait offers need Candybook's item list (not third-party collections, not before a hidden mint is
 * revealed), and every trait must exist. Returns how many NFTs have them all.
 */
async function traitOfferCheck(c, traits) {
  if (Number(c.external) || (Boolean(c.hidden) && !c.revealed_at)) throw new MarketError("Trait offers aren't available for this collection");
  if (Object.keys(traits).length > 5) throw new MarketError('Pick up to 5 trait types');
  for (const [t, vs] of Object.entries(traits)) {
    const [{ n }] = await query(`SELECT COUNT(DISTINCT value) AS n FROM item_traits WHERE collection_id = ? AND trait_type = ? AND value IN (${vs.map(() => '?').join(', ')})`, [c.id, t, ...vs]);
    if (Number(n) !== new Set(vs).size) throw new MarketError(`${t}: that trait isn't in this collection`);
  }
  const tw = traitWhere(traits);
  const [{ n }] = await query(`SELECT COUNT(*) AS n FROM collection_items ci WHERE ci.collection_id = ? AND ${tw.where.join(' AND ')}`, [c.id, ...tw.args]);
  if (!Number(n)) throw new MarketError('No NFT in this collection has all of these traits');
  return Number(n);
}

/** Network fee for an expired offer's automatic refund, paid by the offerer when they make the offer. */
const OFFER_REFUND_GAS = 50_000n;

export async function prepareOffer(user, { asset, collectionId, usd, days = 7, quantity = 1, traits = null }) {
  const wallet = needWallet(user);
  const cents = parseCents(usd);
  const life = OFFER_DAYS.includes(Number(days)) ? Number(days) : 7;
  const qty = asset ? 1 : Math.round(Number(quantity) || 1);
  if (!Number.isFinite(qty) || qty < 1) throw new MarketError('Say how many NFTs the offer is for');
  let c;
  let name = '';
  // Trait offers: collection offers only (an offer on one NFT already names it).
  const traitFilter = !asset && traits && Object.keys(traits).length ? traits : null;
  if (asset) {
    const found = await loadNft(asset);
    c = found.c;
    name = found.nft.name;
    const [listing] = await query("SELECT seller_wallet FROM market_listings WHERE asset = ? AND status = 'ACTIVE'", [asset]);
    if (found.nft.owner === wallet || listing?.seller_wallet === wallet) throw new MarketError("That's your own NFT");
    const [inPool] = await query('SELECT 1 FROM pool_items WHERE asset = ? LIMIT 1', [asset]);
    if (inPool) throw new MarketError('The pool is selling this one. Buy it from the pool on the collection page.');
    if (await auctionOf(asset)) throw new MarketError('This NFT is in an auction. Place a bid on it instead.');
  } else {
    c = await collectionById(String(collectionId ?? ''));
    if (c.suspended) throw new MarketError(PAUSED);
    if (c.creator_wallet === wallet) throw new MarketError("You created this collection, so you can't make a collection offer on it");
    if (traitFilter) {
      const matching = await traitOfferCheck(c, traitFilter);
      if (qty > matching) throw new MarketError('That is more NFTs than have these traits');
    } else if (qty > (Number(c.supply) > 0 ? Number(c.supply) : MAX_QTY_UNKNOWN)) throw new MarketError('That is more NFTs than this collection has');
  }
  const [meta, prices] = await Promise.all([getTokenMeta(), getPrices({ fresh: true })]);
  const { mint, program, ata } = tokenCtx(meta);
  const from = new PublicKey(wallet);
  const amountRaw = centsToRaw(cents, prices.token, meta.decimals);
  const fee = await quoteFee(from);
  const split = splitFee(amountRaw, fee.feeBps);
  // Per NFT: the offer plus its fee. A collection offer for several NFTs locks that many times over.
  const total = (amountRaw + split.fee) * BigInt(qty);
  const bal = await getTokenRaw(wallet, meta.mint, meta.tokenProgram);
  if (bal < total) {
    const shortUsd = (Number(total - bal) / 10 ** meta.decimals) * prices.token;
    return { needTopUp: { cents: Math.max(100, Math.ceil(shortUsd * 100) + 1) } };
  }
  await needSol(wallet);
  const market = marketPublicKey();
  const marketAta = ata(market.toBase58());
  const offerId = randomUUID();
  await query(
    `INSERT INTO market_offers (id, collection_id, asset, user_id, wallet, usd_cents, amount_raw, fee_bps, fee_raw, holder, quantity, traits, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP() + INTERVAL ${life} DAY)`,
    [offerId, c.id, asset || null, user.id, wallet, cents, amountRaw.toString(), fee.feeBps, split.fee.toString(), fee.holder ? 1 : 0, qty, traitFilter ? JSON.stringify(traitFilter) : null]
  );
  const sym = `$${meta.symbol}`;
  return finish({
    onError: () => query("UPDATE market_offers SET status = 'FAILED' WHERE id = ? AND status = 'PENDING'", [offerId]),
    user,
    c,
    trade: { id: randomUUID(), kind: 'offer', offerId, asset: asset || null, usdCents: cents, priceRaw: amountRaw, feeBps: fee.feeBps, feeRaw: split.fee, holder: fee.holder },
    payer: wallet,
    ixs: [
      createAssociatedTokenAccountIdempotentInstruction(from, marketAta, market, mint, program),
      await transferIx(ata(wallet), mint, marketAta, from, total, meta.decimals, program),
      // The network fee for sending it back automatically if the offer expires (paid now, by the offerer).
      SystemProgram.transfer({ fromPubkey: from, toPubkey: deployerKeypair().publicKey, lamports: OFFER_REFUND_GAS }),
    ],
    computeUnits: 80_000,
    summary: `Offer ${formatTokens(amountRaw, meta.decimals, 2)} ${sym} (≈ ${usdText(cents)} now)${qty > 1 ? ` each for up to ${qty}` : ' for'} ${asset ? name || 'this NFT' : `${qty > 1 ? '' : 'any '}${c.name} NFT${qty > 1 ? 's' : ''}${traitFilter ? ` with ${traitText(traitFilter)}` : ''}`}, plus the ${fee.feeBps / 100}% fee. ${formatTokens(total, meta.decimals, 2)} ${sym} wait in the Candybook market wallet for ${life} day${life > 1 ? 's' : ''}: whatever isn't accepted by then comes back to you automatically, or cancel any time.`,
  });
}

async function activeOffer(offerId) {
  const [o] = await query("SELECT * FROM market_offers WHERE id = ? AND status = 'ACTIVE'", [offerId]);
  if (!o) throw new MarketError('That offer is gone');
  return o;
}

const offerOpen = (o) => !o.expires_at || new Date(o.expires_at).getTime() > Date.now();
/** What the offer still has locked: (amount + fee) for each NFT not yet bought. */
export const offerLeft = (o) => (BigInt(o.amount_raw) + BigInt(o.fee_raw)) * BigInt(Math.max(0, Number(o.quantity ?? 1) - Number(o.filled ?? 0)));
const offerLeftCount = (o) => Math.max(0, Number(o.quantity ?? 1) - Number(o.filled ?? 0));

export async function prepareCancelOffer(user, offerId) {
  const wallet = needWallet(user);
  const o = await activeOffer(offerId);
  if (Number(o.user_id) !== Number(user.id) || o.wallet !== wallet) throw new MarketError("That isn't your offer");
  const c = await collectionById(o.collection_id);
  await needSol(wallet);
  const id = randomUUID();
  if (!(await reserve('market_offers', o.id, id, "AND status = 'ACTIVE'"))) throw new MarketError('Someone is accepting it right now. Try again in a few minutes.');
  try {
    const meta = await getTokenMeta();
    const { mint, program, ata } = tokenCtx(meta);
    const owner = new PublicKey(o.wallet);
    const back = offerLeft(o);
    return await finish({
      user,
      c,
      trade: { id, kind: 'cancel_offer', offerId: o.id, asset: o.asset, priceRaw: back },
      payer: wallet,
      ixs: [
        createAssociatedTokenAccountIdempotentInstruction(new PublicKey(wallet), ata(o.wallet), owner, mint, program),
        await transferIx(ata(marketPublicKey().toBase58()), mint, ata(o.wallet), marketPublicKey(), back, meta.decimals, program),
      ],
      computeUnits: 80_000,
      signers: [marketKeypair()],
      summary: `Cancel your offer. ${formatTokens(back, meta.decimals, 2)} $${meta.symbol} come back to your wallet.`,
    });
  } catch (e) {
    await release(id);
    throw e;
  }
}

/** The NFT's owner accepts an offer. For a collection offer, `asset` is the NFT they sell. */
export async function prepareAccept(user, offerId, assetIn) {
  const wallet = needWallet(user);
  const o = await activeOffer(offerId);
  if (!offerOpen(o)) throw new MarketError('That offer has expired');
  if (offerLeftCount(o) < 1) throw new MarketError('That offer is already filled');
  const asset = o.asset || assetIn;
  if (!asset) throw new MarketError('Pick which NFT to sell');
  const { nft, c } = await loadNft(asset);
  if (c.id !== o.collection_id) throw new MarketError("That NFT isn't from this offer's collection");
  const wanted = offerTraits(o);
  if (wanted && !traitsMatch(await itemTraits(c, nft.name), wanted)) throw new MarketError(`This offer is only for NFTs with ${traitText(wanted)}`);
  if (o.wallet === wallet) throw new MarketError("That's your own offer");
  const market = marketPublicKey().toBase58();
  // The seller holds it, or has it listed (then the market sends it and the listing ends).
  const [listing] = await query("SELECT * FROM market_listings WHERE asset = ? AND status = 'ACTIVE'", [asset]);
  const listed = listing && listing.seller_wallet === wallet && nft.owner === market;
  if (!listed && nft.owner !== wallet) throw new MarketError("That NFT isn't in your wallet");
  if (nft.frozen) throw new MarketError("That NFT is locked and can't be sold");
  await needSol(wallet);
  const id = randomUUID();
  if (!(await reserve('market_offers', o.id, id, "AND status = 'ACTIVE'"))) throw new MarketError('Someone else is accepting it right now. Try again in a few minutes.');
  if (listed && !(await reserve('market_listings', listing.id, id, "AND status = 'ACTIVE'"))) {
    await release(id);
    throw new MarketError('Someone is buying that NFT right now. Try again in a few minutes.');
  }
  try {
    const meta = await getTokenMeta();
    const { mint, program, ata } = tokenCtx(meta);
    const seller = new PublicKey(wallet);
    const marketKey = marketPublicKey();
    const marketAta = ata(market);
    const amountRaw = BigInt(o.amount_raw);
    const feeRaw = BigInt(o.fee_raw);
    const feeSplit = splitFee(feeRaw, 10000); // the locked fee itself: half treasury, half burn
    const lean = Boolean(Number(c.external));
    const roy = await royaltyOf(c, asset);
    const royalty = await royaltyIxs(roy, { from: marketAta, authority: marketKey, payer: seller, priceRaw: amountRaw, meta, lean });
    const sellerRaw = amountRaw - royalty.royaltyRaw;
    const move = await nftTransfer(c, { asset, from: listed ? market : wallet, to: o.wallet, payer: wallet, rentTo: wallet });
    const ixs = [
      ...move.ixs,
      ...(await ensureAtaIxs(seller, wallet, meta, lean)),
      await transferIx(marketAta, mint, ata(wallet), marketKey, sellerRaw, meta.decimals, program),
      ...royalty.ixs,
      ...(await feeIxs({ meta, from: marketAta, authority: marketKey, treasuryRaw: feeSplit.treasury, burnRaw: feeSplit.burn })),
    ];
    return await finish({
      user,
      c,
      trade: { id, kind: 'accept', offerId: o.id, listingId: listed ? listing.id : null, asset, counterparty: o.wallet, usdCents: o.usd_cents, priceRaw: amountRaw, royaltyRaw: royalty.royaltyRaw, feeBps: o.fee_bps, feeRaw, treasuryRaw: feeSplit.treasury, burnRaw: feeSplit.burn, holder: Boolean(o.holder) },
      payer: wallet,
      ixs,
      computeUnits: move.computeUnits + 160_000,
      signers: [marketKeypair()],
      lookupTables: move.lookupTables,
      summary: `Sell ${nft.name || 'this NFT'} for ${formatTokens(sellerRaw, meta.decimals, 2)} $${meta.symbol}${royalty.royaltyRaw > 0n ? ` (the offer minus the ${roy.bps / 100}% creator royalty)` : ''}.${
        royalty.to[wallet] ? ` You're also a payout wallet of this collection, so ${formatTokens(royalty.to[wallet], meta.decimals, 2)} of the royalty comes back to you: ${formatTokens(sellerRaw + royalty.to[wallet], meta.decimals, 2)} in total.` : ''
      }${listed ? ' Your listing for it ends.' : ''}`,
    });
  } catch (e) {
    await release(id);
    throw e;
  }
}

// ── submit ──

/** Marks a prepared trade failed and frees what it held (only while it's still pending). */
async function failTrade(t, msg) {
  const r = await query("UPDATE market_trades SET status = 'FAILED', error = ? WHERE id = ? AND status = 'PENDING'", [String(msg).slice(0, 1000), t.id]);
  if (!r.affectedRows) return;
  await release(t.id);
  if (t.kind === 'list') await query("UPDATE market_listings SET status = 'FAILED' WHERE id = ? AND status = 'PENDING'", [t.listing_id]);
  if (t.kind === 'offer') await query("UPDATE market_offers SET status = 'FAILED' WHERE id = ? AND status = 'PENDING'", [t.offer_id]);
  if (t.kind === 'auction') await query("UPDATE market_auctions SET status = 'FAILED' WHERE id = ? AND status = 'PENDING'", [t.auction_id]);
  if (t.kind === 'bid') await query("UPDATE auction_bids SET status = 'FAILED' WHERE id = ? AND status = 'PENDING'", [t.bid_id]);
}

/**
 * Books a trade that landed on chain. Runs once per trade (the first caller wins), whether it was sent
 * through the site or found later by the worker.
 */
export async function confirmTrade(t, signature) {
  const r = await query("UPDATE market_trades SET status = 'CONFIRMED', signature = ?, confirmed_at = UTC_TIMESTAMP() WHERE id = ? AND status = 'PENDING'", [signature, t.id]);
  if (!r.affectedRows) return false;
  const clear = 'reserved_by = NULL, reserved_until = NULL';
  switch (t.kind) {
    case 'list':
      await query(`UPDATE market_listings SET status = 'ACTIVE', ${clear} WHERE id = ?`, [t.listing_id]);
      break;
    case 'delist':
      await query(`UPDATE market_listings SET status = 'CANCELLED', ${clear} WHERE id = ?`, [t.listing_id]);
      break;
    case 'buy':
      await query(`UPDATE market_listings SET status = 'SOLD', ${clear} WHERE id = ?`, [t.listing_id]);
      break;
    case 'offer':
      await query(`UPDATE market_offers SET status = 'ACTIVE', ${clear} WHERE id = ?`, [t.offer_id]);
      break;
    case 'cancel_offer':
      await query(`UPDATE market_offers SET status = 'CANCELLED', ${clear} WHERE id = ?`, [t.offer_id]);
      break;
    case 'accept':
      // One NFT of the offer is bought; it stays open until every NFT it asked for is.
      await query(`UPDATE market_offers SET filled = filled + 1, status = IF(filled >= quantity, 'ACCEPTED', 'ACTIVE'), ${clear} WHERE id = ?`, [t.offer_id]);
      if (t.listing_id) await query(`UPDATE market_listings SET status = 'SOLD', ${clear} WHERE id = ?`, [t.listing_id]);
      break;
    case 'auction':
    case 'cancel_auction':
    case 'bid':
      await onAuctionTrade(t);
      break;
    default:
      break;
  }
  if (BigInt(t.fee_raw) > 0n && (t.kind === 'buy' || t.kind === 'accept')) {
    await query(
      `INSERT IGNORE INTO fee_ledger (tx_signature, kind, payer_wallet, gross_raw, fee_bps, fee_raw, treasury_raw, burn_raw, holder)
       VALUES (?, 'sale', ?, ?, ?, ?, ?, ?, ?)`,
      [signature, t.kind === 'buy' ? t.wallet : t.counterparty, t.price_raw, t.fee_bps, t.fee_raw, t.fee_treasury_raw, t.fee_burn_raw, t.holder]
    ).catch(() => undefined);
  }
  await txLog({ userId: t.user_id, kind: 'MARKET', refId: t.id, stage: `confirm-${t.kind}`, ok: true, message: `Market ${t.kind}${t.asset ? ` ${t.asset}` : ''}`, details: { signature } });
  // The bell: the seller (a sale), the NFT's owner (an offer), the offerer (an accepted offer).
  import('./notifications').then((m) => m.onTrade(t)).catch(() => undefined);
  return true;
}

/**
 * Worker: prepared trades nobody sent back through the site. The market wallet already signed them, so
 * they could still have been sent some other way: look them up on chain and book them, or let them go.
 */
export async function settleStaleTrades() {
  const rows = await query(
    `SELECT * FROM market_trades WHERE status = 'PENDING' AND created_at < UTC_TIMESTAMP() - INTERVAL ${STALE_SECONDS} SECOND ORDER BY created_at LIMIT 10`
  );
  for (const t of rows) {
    if (!(await pastValidity(t.last_valid, t.created_at).catch(() => false))) continue; // could still land
    const found = await findByReference(t.reference).catch(() => undefined);
    if (found === undefined) continue; // RPC trouble: try again next time
    if (found?.signature) await confirmTrade(t, found.signature);
    else await failTrade(t, 'Not sent');
  }
  return rows.length > 0;
}

/** `card`: on a buy, also return the NFT's name and picture (for the site's celebration). */
export async function submitTrade(user, id, signed, { card = false } = {}) {
  const [t] = await query('SELECT * FROM market_trades WHERE id = ? AND user_id = ?', [id, user.id]);
  if (!t) throw new MarketError('Not found');
  if (t.status !== 'PENDING') throw new MarketError(t.status === 'CONFIRMED' ? 'Already done' : t.error ?? 'This one failed, start again');
  if (Date.now() - new Date(t.created_at).getTime() > HOLD_MS) {
    await failTrade(t, 'Expired');
    throw new MarketError('That took too long. Start again.');
  }
  let hash;
  try {
    hash = messageHash(signed);
  } catch {
    throw new MarketError('Invalid signed transaction');
  }
  if (hash !== t.message_hash) throw new MarketError("That transaction doesn't match the one we prepared");
  let signature;
  try {
    signature = await sendSignedTransaction(signed, t.wallet);
  } catch (e) {
    await failTrade(t, e.message);
    await txLog({ userId: user.id, kind: 'MARKET', refId: id, stage: `send-${t.kind}`, ok: false, message: e.message, details: { logs: e.logs?.slice?.(-20) } });
    throw new MarketError(explainTxError(e.message, e.logs ?? []));
  }
  await confirmTrade(t, signature);
  if (!card || t.kind !== 'buy') return { signature, asset: t.asset };
  const [l] = t.listing_id ? await query('SELECT name, image FROM market_listings WHERE id = ?', [t.listing_id]).catch(() => []) : [];
  return { signature, asset: t.asset, nft: await nftCard(t.collection_id, t.asset, { name: l?.name, image: l?.image }) };
}

// ── reads ──

const busySql = '(reserved_until IS NOT NULL AND reserved_until > UTC_TIMESTAMP())';

export async function tokenUsd() {
  const [meta, prices] = await Promise.all([getTokenMeta(), getPrices().catch(() => null)]);
  const price = prices?.token ?? 0;
  return { meta, toUsd: (raw) => Number(((Number(raw) / 10 ** meta.decimals) * price).toFixed(2)) };
}

function offerView(o, toUsd, meta, me) {
  const qty = Number(o.quantity ?? 1);
  return {
    id: o.id,
    asset: o.asset,
    wallet: o.wallet,
    tokens: formatTokens(BigInt(o.amount_raw), meta.decimals, 2),
    usdNow: toUsd(o.amount_raw),
    usdThen: o.usd_cents / 100,
    quantity: qty,
    traits: offerTraits(o),
    left: Math.max(0, qty - Number(o.filled ?? 0)),
    expiresAt: o.expires_at ?? null,
    busy: Boolean(o.busy),
    mine: Boolean(me && o.wallet === me),
    createdAt: o.created_at,
  };
}

/** Offers that can still be accepted (active and not past their end). */
const OPEN = "status = 'ACTIVE' AND (expires_at IS NULL OR expires_at > UTC_TIMESTAMP())";

const SORTS = { price: 'l.usd_cents ASC', 'price-desc': 'l.usd_cents DESC', new: 'l.created_at DESC', rarity: 'ci.rarity_rank IS NULL, ci.rarity_rank ASC, l.usd_cents ASC' };

/** traits: { [traitType]: [values] }, from "Type:Value" strings. Values of one type are OR'd, types are AND'd. */
/**
 * SQL for a trait filter ({ type: [values] }) on items joined as `ci` (collection_items): values of
 * one type are OR, types are AND. Returns { where: [...conditions], args }.
 */
export function traitWhere(traits = {}) {
  const where = [];
  const args = [];
  for (const [t, values] of Object.entries(traits ?? {})) {
    if (!Array.isArray(values) || !values.length) continue;
    where.push(`EXISTS (SELECT 1 FROM item_traits it WHERE it.collection_id = ci.collection_id AND it.idx = ci.idx AND it.trait_type = ? AND it.value IN (${values.map(() => '?').join(', ')}))`);
    args.push(String(t).slice(0, 100), ...values.map((v) => String(v).slice(0, 200)));
  }
  return { where, args };
}

/** A trait filter from a request body: { type: [values] } with sane limits. */
export function cleanTraits(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [t, vs] of Object.entries(raw).slice(0, 20)) {
    const list = (Array.isArray(vs) ? vs : [vs]).filter((v) => typeof v === 'string' || typeof v === 'number').slice(0, 50).map(String);
    if (list.length) out[String(t).slice(0, 100)] = list;
  }
  return out;
}

export function parseTraitFilter(list) {
  const out = {};
  for (const raw of (Array.isArray(list) ? list : []).slice(0, 30)) {
    const at = String(raw).indexOf(':');
    if (at < 1) continue;
    const t = String(raw).slice(0, at).slice(0, 64);
    const v = String(raw).slice(at + 1).slice(0, 128);
    (out[t] ??= []).includes(v) || out[t].push(v);
  }
  return out;
}

/**
 * The cheapest way to get one NFT of the collection right now: the lowest holder listing, the pool's buy
 * price (when it has NFTs for sale) or, while the mint is live, the mint price. Returns { cents, source }
 * where source is 'listings' | 'pool' | 'mint' (null when there is no way to buy one).
 */
export async function floorOf(c, listedCents) {
  const options = [];
  if (listedCents != null) options.push({ cents: listedCents, source: 'listings' });
  const curve = c.pricing === 'curve';
  if (curve) {
    const { curveNextCents } = await import('./pool');
    const [[{ n }], next] = await Promise.all([
      query('SELECT COUNT(*) AS n FROM pool_items WHERE collection_id = ? AND (reserved_until IS NULL OR reserved_until < UTC_TIMESTAMP())', [c.id]),
      curveNextCents(c).catch(() => null),
    ]);
    if (next != null && Number(n) > 0) options.push({ cents: next, source: 'pool' });
    if (next != null && c.status === 'LIVE' && Number(c.minted) < Number(c.supply)) options.push({ cents: next, source: 'mint' });
  } else if (c.status === 'LIVE' && Number(c.minted) < Number(c.supply)) {
    const { getPhases, phaseState } = await import('./collections');
    const all = (await getPhases(c.id)).filter((p) => phaseState(p) === 'live');
    // The price anyone can mint at, or the cheapest live phase when only gated ones are open.
    const live = all.some((p) => p.gate === 'public') ? all.filter((p) => p.gate === 'public') : all;
    if (live.length) options.push({ cents: Math.min(...live.map((p) => Number(p.price_cents))), source: 'mint' });
  }
  if (!options.length) return { cents: null, source: null };
  // Ties go to the earlier option: a listing first, then the pool, then the mint.
  return options.reduce((best, o) => (o.cents < best.cents ? o : best));
}

/** A collection's marketplace: listings (one page, filterable by trait), floor, offers, volume, sales and history. */
export async function collectionMarket(c, { page = 1, limit = 24, sort = 'price', me = null, traits = {}, q = null, minUsd = null, maxUsd = null } = {}) {
  const { meta, toUsd } = await tokenUsd();
  const ranked = await ensureRarity(c).catch(() => false);
  const order = SORTS[sort] ?? SORTS.price;
  // Listings joined to their item (by name) for rarity, and filtered by the chosen traits.
  const join = 'LEFT JOIN collection_items ci ON ci.collection_id = l.collection_id AND ci.name = l.name';
  const where = ["l.collection_id = ? AND l.status = 'ACTIVE'"];
  const args = [c.id];
  const tw = traitWhere(traits);
  where.push(...tw.where);
  args.push(...tw.args);
  // Name search and a price range (USD).
  const like = nameLike(q);
  if (like) {
    where.push('l.name LIKE ?');
    args.push(like);
  }
  const lo = Number(minUsd);
  const hi = Number(maxUsd);
  if (minUsd !== null && minUsd !== '' && Number.isFinite(lo) && lo > 0) {
    where.push('l.usd_cents >= ?');
    args.push(Math.round(lo * 100));
  }
  if (maxUsd !== null && maxUsd !== '' && Number.isFinite(hi) && hi > 0) {
    where.push('l.usd_cents <= ?');
    args.push(Math.round(hi * 100));
  }
  const w = where.join(' AND ');
  const [[stats], [matched], listings, offers, sales, facets, [size]] = await Promise.all([
    query(
      `SELECT (SELECT COUNT(*) FROM market_listings WHERE collection_id = ? AND status = 'ACTIVE') AS listed,
              (SELECT MIN(usd_cents) FROM market_listings WHERE collection_id = ? AND status = 'ACTIVE') AS floor,
              (SELECT COUNT(*) FROM market_trades WHERE collection_id = ? AND kind IN ('buy', 'accept') AND status = 'CONFIRMED') AS sales,
              (SELECT COALESCE(SUM(usd_cents), 0) FROM market_trades WHERE collection_id = ? AND kind IN ('buy', 'accept') AND status = 'CONFIRMED') AS volume`,
      [c.id, c.id, c.id, c.id]
    ),
    query(`SELECT COUNT(*) AS n FROM market_listings l ${join} WHERE ${w}`, args),
    query(
      `SELECT l.id, l.asset, l.name, l.image, l.usd_cents, l.seller_wallet, ci.rarity_rank, ${busySql.replace(/reserved/g, 'l.reserved')} AS busy
       FROM market_listings l ${join} WHERE ${w} ORDER BY ${order} LIMIT ${Number(limit)} OFFSET ${Number((page - 1) * limit)}`,
      args
    ),
    query(
      `SELECT *, ${busySql} AS busy FROM market_offers WHERE collection_id = ? AND asset IS NULL AND ${OPEN}
       ORDER BY amount_raw DESC, created_at ASC LIMIT 50`,
      [c.id]
    ),
    query(
      `SELECT t.asset, t.usd_cents, t.price_raw, t.kind, t.confirmed_at, t.signature,
              COALESCE(l.name, al.name, mi.name) AS name, COALESCE(l.image, al.image, mi.image_cdn) AS image
       FROM market_trades t
       LEFT JOIN market_listings l ON l.id = t.listing_id
       LEFT JOIN market_listings al ON al.id = (SELECT x.id FROM market_listings x WHERE x.asset = t.asset ORDER BY x.created_at DESC LIMIT 1)
       LEFT JOIN mints mm ON mm.id = (SELECT y.id FROM mints y WHERE y.asset = t.asset AND y.status = 'CONFIRMED' LIMIT 1)
       LEFT JOIN collection_items mi ON mi.collection_id = mm.collection_id AND mi.idx = mm.item_idx
       WHERE t.collection_id = ? AND t.kind IN ('buy', 'accept') AND t.status = 'CONFIRMED' ORDER BY t.confirmed_at DESC LIMIT 50`,
      [c.id]
    ),
    // Every trait value with how many listed NFTs have it (for the filter panel).
    ranked
      ? query(
          `SELECT it.trait_type, it.value, COUNT(l.id) AS listed, COUNT(*) AS total
           FROM item_traits it
           JOIN collection_items ci2 ON ci2.collection_id = it.collection_id AND ci2.idx = it.idx
           LEFT JOIN market_listings l ON l.collection_id = it.collection_id AND l.name = ci2.name AND l.status = 'ACTIVE'
           WHERE it.collection_id = ? GROUP BY it.trait_type, it.value ORDER BY it.trait_type, total ASC`,
          [c.id]
        )
      : [],
    query('SELECT COUNT(*) AS n FROM collection_items WHERE collection_id = ?', [c.id]),
  ]);
  const listed = Number(stats.listed);
  const total = Number(matched.n);
  const floor = await floorOf(c, stats.floor != null ? Number(stats.floor) : null);
  const traitPanel = {};
  for (const f of facets) (traitPanel[f.trait_type] ??= []).push({ value: f.value, listed: Number(f.listed), total: Number(f.total) });
  return {
    listed,
    matched: total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
    floorUsd: floor.cents != null ? floor.cents / 100 : null,
    floorSource: floor.source,
    listedFloorUsd: stats.floor != null ? stats.floor / 100 : null,
    sales: Number(stats.sales),
    volumeUsd: Number(stats.volume) / 100,
    royaltyPct: c.royalty_bps / 100,
    supply: Number(size.n),
    rarity: Boolean(ranked),
    traits: Object.entries(traitPanel).map(([trait, values]) => ({ trait, values })),
    listings: listings.map((l) => ({
      id: l.id,
      asset: l.asset,
      name: l.name,
      image: l.image,
      usd: l.usd_cents / 100,
      rank: l.rarity_rank ?? null,
      seller: l.seller_wallet,
      busy: Boolean(l.busy),
      mine: Boolean(me && l.seller_wallet === me),
    })),
    offers: offers.map((o) => offerView(o, toUsd, meta, me)),
    topOfferUsd: (() => {
      const top = offers.find((o) => !o.traits);
      return top ? toUsd(top.amount_raw) : null;
    })(),
    recent: sales.map((s) => ({ asset: s.asset, name: s.name, image: s.image, usd: s.kind === 'buy' ? s.usd_cents / 100 : toUsd(s.price_raw), kind: s.kind, at: s.confirmed_at, signature: s.signature })),
  };
}

/** Last 30 days: daily volume and sales (from trades) and the closing floor (from the worker's snapshots). */
export async function marketHistory(c) {
  const [{ toUsd }, trades, floors] = await Promise.all([
    tokenUsd(),
    query(
      `SELECT DATE_FORMAT(confirmed_at, '%Y-%m-%d') AS day, COUNT(*) AS sales,
              COALESCE(SUM(IF(kind = 'buy', usd_cents, 0)), 0) AS buy_cents, COALESCE(SUM(IF(kind = 'accept', price_raw, 0)), 0) AS accept_raw
       FROM market_trades WHERE collection_id = ? AND kind IN ('buy', 'accept') AND status = 'CONFIRMED'
         AND confirmed_at > UTC_TIMESTAMP() - INTERVAL 30 DAY GROUP BY day`,
      [c.id]
    ),
    query(`SELECT DATE_FORMAT(day, '%Y-%m-%d') AS day, floor_cents, listed FROM market_daily WHERE collection_id = ? AND day > UTC_DATE() - INTERVAL 30 DAY`, [c.id]),
  ]);
  const byDay = new Map();
  const today = new Date();
  for (let i = 29; i >= 0; i--) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - i)).toISOString().slice(0, 10);
    byDay.set(d, { day: d, volumeUsd: 0, sales: 0, floorUsd: null, listed: null });
  }
  for (const t of trades) {
    const row = byDay.get(t.day);
    if (row) Object.assign(row, { sales: Number(t.sales), volumeUsd: Number((Number(t.buy_cents) / 100 + toUsd(t.accept_raw)).toFixed(2)) });
  }
  for (const f of floors) {
    const row = byDay.get(f.day);
    if (row) Object.assign(row, { floorUsd: f.floor_cents != null ? f.floor_cents / 100 : null, listed: Number(f.listed) });
  }
  return [...byDay.values()];
}

/** One NFT's market: its listing, offers on it, the collection's best offers, past sales and the pool. */
export async function nftMarket(asset, me = null) {
  if (!isAddress(asset)) throw new MarketError('Pick an NFT');
  const raw = await rawAsset(asset).catch(() => null);
  const nft = raw ? assetView(raw) : null;
  let c = nft ? await collectionByAddress(nft.collection) : null;
  // Any other verified collection can be traded too (its marketplace row is made on first view).
  if (!c && raw) {
    try {
      c = await ensureExternal(raw);
    } catch (e) {
      if (!(e instanceof ExternalError)) throw e;
      return { tradable: false, reason: e.message };
    }
  }
  if (!c) return { tradable: false };
  const external = Boolean(Number(c.external));
  const { meta, toUsd } = await tokenUsd();
  const [[listing], offers, collectionOffers, sales, pool, [poolItem]] = await Promise.all([
    query(`SELECT id, usd_cents, seller_wallet, ${busySql} AS busy FROM market_listings WHERE asset = ? AND status = 'ACTIVE' LIMIT 1`, [asset]),
    query(`SELECT *, ${busySql} AS busy FROM market_offers WHERE asset = ? AND ${OPEN} ORDER BY amount_raw DESC LIMIT 20`, [asset]),
    query(`SELECT *, ${busySql} AS busy FROM market_offers WHERE collection_id = ? AND asset IS NULL AND ${OPEN} ORDER BY amount_raw DESC LIMIT 50`, [c.id]),
    query(
      `SELECT kind, usd_cents, price_raw, wallet, counterparty, confirmed_at, signature FROM market_trades
       WHERE asset = ? AND kind IN ('buy', 'accept') AND status = 'CONFIRMED' ORDER BY confirmed_at DESC LIMIT 10`,
      [asset]
    ),
    poolState(c).catch(() => null),
    query(`SELECT (reserved_until IS NOT NULL AND reserved_until > UTC_TIMESTAMP()) AS busy FROM pool_items WHERE collection_id = ? AND asset = ? LIMIT 1`, [c.id, asset]),
  ]);
  const rarity = external ? null : await rankOf(c, nft.name).catch(() => null);
  // Collection offers this NFT can fill: trait offers only when it has those traits.
  const have = collectionOffers.some((o) => o.traits) ? await itemTraits(c, nft.name).catch(() => ({})) : {};
  const fits = collectionOffers.filter((o) => !offerTraits(o) || traitsMatch(have, offerTraits(o))).slice(0, 5);
  const auction = await auctionView(asset, me, { meta, toUsd });
  const royaltyBps = external ? (await externalRoyalty(asset).catch(() => ({ bps: Number(c.royalty_bps) }))).bps : Number(c.royalty_bps);
  const owner = listing ? listing.seller_wallet : auction && nft.owner === marketPublicKey().toBase58() ? auction.seller : nft.owner;
  return {
    tradable: true,
    collectionId: c.id,
    collectionName: c.name,
    slug: c.slug,
    verified: Boolean(c.verified),
    external,
    royaltyPct: royaltyBps / 100,
    rarity,
    owner,
    mine: Boolean(me && owner === me),
    listing: listing ? { id: listing.id, usd: listing.usd_cents / 100, seller: listing.seller_wallet, busy: Boolean(listing.busy) } : null,
    offers: offers.map((o) => offerView(o, toUsd, meta, me)),
    collectionOffers: fits.map((o) => offerView(o, toUsd, meta, me)),
    auction,
    sales: sales.map((s) => ({ usd: s.kind === 'buy' ? s.usd_cents / 100 : toUsd(s.price_raw), buyer: s.kind === 'buy' ? s.wallet : s.counterparty, seller: s.kind === 'buy' ? s.counterparty : s.wallet, at: s.confirmed_at, signature: s.signature })),
    // Bonding-curve collections: the holder can also sell straight to the pool (not while it's listed).
    // Bonding-curve collections: this NFT was sold back to the pool, which sells it at the curve price.
    poolSale: poolItem && pool ? { usd: pool.buyUsd, busy: Boolean(poolItem.busy) } : null,
    pool: pool && pool.circulating > 0 ? { sellNetUsd: pool.sellNetUsd, buyUsd: pool.buyUsd } : pool ? { sellNetUsd: null, buyUsd: pool.buyUsd } : null,
  };
}

/** The signed-in wallet's active listings and offers. */
export async function myMarket(user) {
  const wallet = user.wallet_address;
  if (!wallet) return { listings: [], offers: [], auctions: [], bids: [] };
  const { meta, toUsd } = await tokenUsd();
  const [listings, offers] = await Promise.all([
    query(
      `SELECT l.id, l.asset, l.name, l.image, l.usd_cents, ${busySql.replace(/reserved/g, 'l.reserved')} AS busy, c.name AS collection_name, c.slug
       FROM market_listings l JOIN collections c ON c.id = l.collection_id WHERE l.seller_wallet = ? AND l.status = 'ACTIVE' ORDER BY l.created_at DESC LIMIT 200`,
      [wallet]
    ),
    query(
      `SELECT o.*, ${busySql.replace(/reserved/g, 'o.reserved')} AS busy, c.name AS collection_name, c.slug, l.name AS nft_name
       FROM market_offers o JOIN collections c ON c.id = o.collection_id
       LEFT JOIN market_listings l ON l.asset = o.asset AND l.status = 'ACTIVE'
       WHERE o.wallet = ? AND o.status = 'ACTIVE' ORDER BY o.created_at DESC LIMIT 200`,
      [wallet]
    ),
  ]);
  return {
    listings: listings.map((l) => ({ id: l.id, asset: l.asset, name: l.name, image: l.image, usd: l.usd_cents / 100, busy: Boolean(l.busy), collectionName: l.collection_name, slug: l.slug })),
    offers: offers.map((o) => ({ ...offerView(o, toUsd, meta, wallet), collectionName: o.collection_name, slug: o.slug, nftName: o.nft_name })),
    received: await receivedOffers(wallet, listings, toUsd, meta),
    ...(await myAuctions(wallet)),
  };
}

/**
 * Offers this wallet can accept: offers on NFTs it holds or has listed, and collection offers on
 * collections it holds NFTs from. Accepting picks which NFT to sell.
 */
async function receivedOffers(wallet, listings, toUsd, meta) {
  const held = await walletNfts(wallet, null, { all: true }).catch(() => []);
  const assets = [...new Set([...held.map((n) => n.id), ...listings.map((l) => l.asset)])];
  const names = new Map([...held.map((n) => [n.id, n.name]), ...listings.map((l) => [l.asset, l.name])]);
  const addresses = [...new Set(held.map((n) => n.collection).filter(Boolean))];
  const slugs = [...new Set(listings.map((l) => l.slug))];
  if (!assets.length) return [];
  const marks = (list) => list.map(() => '?').join(', ');
  const cols = await query(
    `SELECT id FROM collections WHERE suspended = 0 AND (${addresses.length ? `collection_address IN (${marks(addresses)})` : '0'} OR ${slugs.length ? `slug IN (${marks(slugs)})` : '0'})`,
    [...addresses, ...slugs]
  );
  const ids = cols.map((c) => c.id);
  const rows = await query(
    `SELECT o.*, ${busySql.replace(/reserved/g, 'o.reserved')} AS busy, c.name AS collection_name, c.slug, c.collection_address
     FROM market_offers o JOIN collections c ON c.id = o.collection_id
     WHERE o.wallet <> ? AND ${OPEN.replace(/status|expires_at/g, (m) => `o.${m}`)} AND c.suspended = 0
       AND (o.asset IN (${marks(assets)}) ${ids.length ? `OR (o.asset IS NULL AND o.collection_id IN (${marks(ids)}))` : ''})
     ORDER BY o.amount_raw DESC LIMIT 50`,
    [wallet, ...assets, ...ids]
  );
  // Trait offers: only when one of the NFTs they hold has those traits.
  const fit = new Set();
  for (const o of rows) {
    const wanted = !o.asset && offerTraits(o);
    if (!wanted) continue;
    for (const n of held.filter((h) => h.collection === o.collection_address)) {
      if (traitsMatch(await itemTraits({ id: o.collection_id }, n.name), wanted)) {
        fit.add(o.id);
        break;
      }
    }
  }
  return rows
    .filter((o) => o.asset || !offerTraits(o) || fit.has(o.id))
    .map((o) => ({ ...offerView(o, toUsd, meta, wallet), collectionName: o.collection_name, slug: o.slug, collectionAddress: o.collection_address, nftName: o.asset ? names.get(o.asset) ?? null : null }))
    .filter((o) => o.left > 0);
}

/** Collection ids -> { floorUsd, listed } for cards. */
export async function floors(collectionIds) {
  if (!collectionIds.length) return new Map();
  const rows = await query(
    `SELECT collection_id, MIN(usd_cents) AS floor, COUNT(*) AS listed FROM market_listings
     WHERE status = 'ACTIVE' AND collection_id IN (${collectionIds.map(() => '?').join(', ')}) GROUP BY collection_id`,
    collectionIds
  );
  return new Map(rows.map((r) => [r.collection_id, { floorUsd: r.floor / 100, listed: Number(r.listed) }]));
}

const OVERVIEW_SORTS = {
  volume: 'volume DESC, listed DESC, c.live_at DESC',
  floor: 'floor_cents IS NULL, floor_cents ASC',
  listed: 'listed DESC, volume DESC',
  new: 'c.live_at DESC',
};

/** The marketplace page: every tradable collection with its floor, top offer, listings and volume, plus the newest listings. */
export async function marketOverview({ page = 1, limit = 20, sort = 'volume', q = '', me = null } = {}) {
  const { meta, toUsd } = await tokenUsd();
  const order = OVERVIEW_SORTS[sort] ?? OVERVIEW_SORTS.volume;
  const search = String(q || '').trim().slice(0, 60);
  // Only collections with something for sale right now: marketplace listings, NFTs sold back to a
  // bonding-curve pool (sold at the curve price), or a mint that's live (past sales show in the activity log).
  // The floor is the cheapest of those: lowest listing, pool price or mint price.
  const from = `collections c
       LEFT JOIN (SELECT collection_id, MIN(usd_cents) AS floor, COUNT(*) AS listed FROM market_listings WHERE status = 'ACTIVE' GROUP BY collection_id) l ON l.collection_id = c.id
       LEFT JOIN (SELECT collection_id, COUNT(*) AS items FROM pool_items GROUP BY collection_id) pi ON pi.collection_id = c.id
       LEFT JOIN (SELECT collection_id, COUNT(*) AS steps FROM pool_steps GROUP BY collection_id) ps ON ps.collection_id = c.id
       LEFT JOIN (SELECT collection_id, SUM(usd_cents) AS volume, COUNT(*) AS sales FROM market_trades WHERE kind IN ('buy', 'accept') AND status = 'CONFIRMED' GROUP BY collection_id) t ON t.collection_id = c.id
       LEFT JOIN (SELECT collection_id, MAX(amount_raw) AS top_raw FROM market_offers WHERE asset IS NULL AND traits IS NULL AND ${OPEN} GROUP BY collection_id) o ON o.collection_id = c.id
       LEFT JOIN (SELECT collection_id, MIN(price_cents) AS price FROM collection_phases
                  WHERE start_at <= UTC_TIMESTAMP() AND (end_at IS NULL OR end_at > UTC_TIMESTAMP()) GROUP BY collection_id) ph ON ph.collection_id = c.id`;
  const curveNow = `ROUND(c.curve_start_cents * (1 + c.curve_step_bps / 10000 * COALESCE(ps.steps, 0)))`;
  const poolFloor = `(CASE WHEN c.pricing = 'curve' AND pi.items > 0 THEN ${curveNow} END)`;
  // The mint price while the mint is live: the curve's next price, or the cheapest live phase.
  const mintFloor = `(CASE WHEN c.status = 'LIVE' AND c.minted < c.supply THEN (CASE WHEN c.pricing = 'curve' THEN IF(ph.price IS NULL, NULL, ${curveNow}) ELSE ph.price END) END)`;
  const NONE = 99999999999;
  const floorSql = `NULLIF(LEAST(COALESCE(l.floor, ${NONE}), COALESCE(${poolFloor}, ${NONE}), COALESCE(${mintFloor}, ${NONE})), ${NONE})`;
  const where = `c.status IN ('LIVE', 'ENDING', 'CLOSED', 'EXTERNAL') AND c.suspended = 0 AND ((COALESCE(l.listed, 0) + COALESCE(pi.items, 0)) > 0 OR ${mintFloor} IS NOT NULL)${search ? ' AND c.name LIKE ?' : ''}`;
  const args = search ? [`%${search.replace(/[%_\\]/g, (m) => `\\${m}`)}%`] : [];
  const [[count], rows, [totals], latest] = await Promise.all([
    query(`SELECT COUNT(*) AS n FROM ${from} WHERE ${where}`, args),
    query(
      `SELECT c.id, c.slug, c.name, c.image_url, c.verified, c.minted, c.supply, c.status, c.external,
              ${floorSql} AS floor_cents, ${mintFloor} AS mint_cents,
              COALESCE(l.listed, 0) + COALESCE(pi.items, 0) AS listed, COALESCE(pi.items, 0) AS in_pool, COALESCE(t.volume, 0) AS volume, COALESCE(t.sales, 0) AS sales, o.top_raw
       FROM ${from}
       WHERE ${where} ORDER BY ${order} LIMIT ${Number(limit)} OFFSET ${Number((page - 1) * limit)}`,
      args
    ),
    query(
      `SELECT (SELECT COUNT(*) FROM market_listings WHERE status = 'ACTIVE')
                + (SELECT COUNT(*) FROM pool_items p JOIN collections pc ON pc.id = p.collection_id WHERE pc.suspended = 0) AS listed,
              (SELECT COUNT(*) FROM market_trades WHERE kind IN ('buy', 'accept') AND status = 'CONFIRMED') AS sales,
              (SELECT COALESCE(SUM(usd_cents), 0) FROM market_trades WHERE kind IN ('buy', 'accept') AND status = 'CONFIRMED') AS volume`
    ),
    query(
      `SELECT l.id, l.asset, l.name, l.image, l.usd_cents, l.seller_wallet, ${busySql.replace(/reserved/g, 'l.reserved')} AS busy,
              c.name AS collection_name, c.slug, c.verified
       FROM market_listings l JOIN collections c ON c.id = l.collection_id
       WHERE l.status = 'ACTIVE' AND c.suspended = 0 ORDER BY l.created_at DESC LIMIT 12`
    ),
  ]);
  const total = Number(count.n);
  return {
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
    totals: { listed: Number(totals.listed), sales: Number(totals.sales), volumeUsd: Number(totals.volume) / 100 },
    collections: rows.map((r) => ({
      slug: r.slug,
      name: r.name,
      image: r.image_url,
      verified: Boolean(r.verified),
      external: Boolean(Number(r.external)),
      minted: r.minted,
      floorUsd: r.floor_cents != null ? Number(r.floor_cents) / 100 : null,
      // 'mint' when nothing listed or in the pool is cheaper than minting one.
      floorSource: r.floor_cents != null && r.mint_cents != null && Number(r.mint_cents) <= Number(r.floor_cents) ? 'mint' : r.floor_cents != null ? 'market' : null,
      minting: r.mint_cents != null,
      topOfferUsd: r.top_raw != null ? toUsd(r.top_raw) : null,
      listed: Number(r.listed),
      inPool: Number(r.in_pool),
      volumeUsd: Number(r.volume) / 100,
      sales: Number(r.sales),
    })),
    latest: latest.map((l) => ({
      id: l.id,
      asset: l.asset,
      name: l.name,
      image: l.image,
      usd: l.usd_cents / 100,
      busy: Boolean(l.busy),
      mine: Boolean(me && l.seller_wallet === me),
      collectionName: l.collection_name,
      slug: l.slug,
      verified: Boolean(l.verified),
    })),
    symbol: meta.symbol,
  };
}

const LOG_KINDS = { list: 'Listed', delist: 'Listing cancelled', buy: 'Sold', offer: 'Offer made', cancel_offer: 'Offer cancelled', accept: 'Offer accepted', expire: 'Offer expired', auction: 'Auction started', bid: 'Bid', cancel_auction: 'Auction cancelled' };

/** Every confirmed marketplace transaction, newest first (the activity log on the marketplace page). */
export async function marketLog({ page = 1, limit = 20, collectionId = null, wallet = null, kinds = null } = {}) {
  const { toUsd } = await tokenUsd();
  // Optional filters (used by the public API): one collection, one wallet (either side), some kinds.
  const where = ["t.status = 'CONFIRMED'"];
  const args = [];
  if (collectionId) (where.push('t.collection_id = ?'), args.push(collectionId));
  if (wallet) (where.push('(t.wallet = ? OR t.counterparty = ?)'), args.push(wallet, wallet));
  if (kinds?.length) (where.push(`t.kind IN (${kinds.map(() => '?').join(', ')})`), args.push(...kinds));
  const w = where.join(' AND ');
  const [[count], rows] = await Promise.all([
    query(`SELECT COUNT(*) AS n FROM market_trades t WHERE ${w}`, args),
    query(
      `SELECT t.kind, t.asset, t.wallet, t.counterparty, t.usd_cents, t.price_raw, t.signature, t.confirmed_at,
              COALESCE(l.name, au.name, al.name, mi.name) AS nft_name, COALESCE(l.image, au.image, al.image, mi.image_cdn) AS image,
              l.usd_cents AS listing_cents, o.usd_cents AS offer_cents, c.name AS collection_name, c.slug, c.verified
       FROM market_trades t
       JOIN collections c ON c.id = t.collection_id
       LEFT JOIN market_listings l ON l.id = t.listing_id
       LEFT JOIN market_auctions au ON au.id = t.auction_id
       LEFT JOIN market_offers o ON o.id = t.offer_id
       -- Accepted offers have no listing of their own: find the NFT's name and picture from any listing
       -- of it, or from the mint that made it.
       LEFT JOIN market_listings al ON al.id = (SELECT x.id FROM market_listings x WHERE x.asset = t.asset ORDER BY x.created_at DESC LIMIT 1)
       LEFT JOIN mints mm ON mm.id = (SELECT y.id FROM mints y WHERE y.asset = t.asset AND y.status = 'CONFIRMED' LIMIT 1)
       LEFT JOIN collection_items mi ON mi.collection_id = mm.collection_id AND mi.idx = mm.item_idx
       WHERE ${w} ORDER BY t.confirmed_at DESC, t.created_at DESC
       LIMIT ${Number(limit)} OFFSET ${Number((page - 1) * limit)}`,
      args
    ),
  ]);
  const total = Number(count.n);
  return {
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
    rows: rows.map((r) => {
      const cents = r.usd_cents || (r.kind === 'delist' || r.kind === 'list' ? r.listing_cents : r.offer_cents) || 0;
      const sale = r.kind === 'buy' || r.kind === 'accept';
      return {
        kind: r.kind,
        label: LOG_KINDS[r.kind] ?? r.kind,
        asset: r.asset,
        name: r.nft_name,
        image: r.image,
        collectionName: r.collection_name,
        slug: r.slug,
        verified: Boolean(r.verified),
        usd: r.kind === 'accept' && !r.usd_cents ? toUsd(r.price_raw) : cents / 100,
        // Who did it, and for sales who was on the other side.
        from: sale ? (r.kind === 'buy' ? r.counterparty : r.wallet) : r.wallet,
        to: sale ? (r.kind === 'buy' ? r.wallet : r.counterparty) : null,
        signature: r.signature,
        at: r.confirmed_at,
      };
    }),
  };
}

/**
 * One page of a marketplace-wide block (for the marketplace page and the API):
 *   listings  newest holder listings
 *   pool      NFTs bonding-curve pools are selling, newest first, at each pool's current price
 *   offers    open offers (on one NFT or a whole collection), highest first
 * Returns { kind, total, page, pages, rows }.
 */
export async function marketFeed(kind, { page = 1, limit = 12, me = null } = {}) {
  const off = Number((page - 1) * limit);
  const lim = Number(limit);
  const { meta, toUsd } = await tokenUsd();
  let total = 0;
  let rows = [];
  if (kind === 'pool') {
    const [[{ n }], items] = await Promise.all([
      query("SELECT COUNT(*) AS n FROM pool_items p JOIN collections c ON c.id = p.collection_id WHERE c.suspended = 0 AND c.status IN ('LIVE', 'ENDING', 'CLOSED')"),
      query(
        `SELECT p.asset, p.name, p.image, (p.reserved_until IS NOT NULL AND p.reserved_until > UTC_TIMESTAMP()) AS busy,
                c.id AS cid, c.name AS collection_name, c.slug, c.verified
         FROM pool_items p JOIN collections c ON c.id = p.collection_id
         WHERE c.suspended = 0 AND c.status IN ('LIVE', 'ENDING', 'CLOSED') ORDER BY p.acquired_at DESC LIMIT ${lim} OFFSET ${off}`
      ),
    ]);
    // Each pool's price right now (one look per collection on the page).
    const prices = new Map();
    for (const cid of [...new Set(items.map((i) => i.cid))]) {
      const c = await collectionById(cid).catch(() => null);
      const st = c ? await poolState(c).catch(() => null) : null;
      prices.set(cid, st?.buyUsd ?? null);
    }
    total = Number(n);
    rows = items.map((i) => ({
      asset: i.asset,
      name: i.name,
      image: i.image,
      busy: Boolean(i.busy),
      usd: prices.get(i.cid),
      collectionId: i.cid,
      collectionName: i.collection_name,
      slug: i.slug,
      verified: Boolean(i.verified),
    }));
  } else if (kind === 'offers') {
    const where = "o.status = 'ACTIVE' AND (o.expires_at IS NULL OR o.expires_at > UTC_TIMESTAMP()) AND c.suspended = 0";
    const [[{ n }], offers] = await Promise.all([
      query(`SELECT COUNT(*) AS n FROM market_offers o JOIN collections c ON c.id = o.collection_id WHERE ${where} AND o.filled < o.quantity`),
      query(
        `SELECT o.*, ${busySql.replace(/reserved/g, 'o.reserved')} AS busy, c.name AS collection_name, c.slug, c.verified, c.collection_address,
                (SELECT l.name FROM market_listings l WHERE l.asset = o.asset ORDER BY l.created_at DESC LIMIT 1) AS nft_name
         FROM market_offers o JOIN collections c ON c.id = o.collection_id
         WHERE ${where} AND o.filled < o.quantity ORDER BY o.usd_cents DESC, o.created_at ASC LIMIT ${lim} OFFSET ${off}`
      ),
    ]);
    total = Number(n);
    rows = offers.map((o) => ({
      ...offerView(o, toUsd, meta, me),
      collectionName: o.collection_name,
      slug: o.slug,
      verified: Boolean(o.verified),
      collectionAddress: o.collection_address,
      nftName: o.nft_name,
    }));
  } else {
    const [[{ n }], listings] = await Promise.all([
      query("SELECT COUNT(*) AS n FROM market_listings l JOIN collections c ON c.id = l.collection_id WHERE l.status = 'ACTIVE' AND c.suspended = 0"),
      query(
        `SELECT l.id, l.asset, l.name, l.image, l.usd_cents, l.seller_wallet, ${busySql.replace(/reserved/g, 'l.reserved')} AS busy,
                c.name AS collection_name, c.slug, c.verified
         FROM market_listings l JOIN collections c ON c.id = l.collection_id
         WHERE l.status = 'ACTIVE' AND c.suspended = 0 ORDER BY l.created_at DESC LIMIT ${lim} OFFSET ${off}`
      ),
    ]);
    total = Number(n);
    rows = listings.map((l) => ({
      id: l.id,
      asset: l.asset,
      name: l.name,
      image: l.image,
      usd: l.usd_cents / 100,
      busy: Boolean(l.busy),
      mine: Boolean(me && l.seller_wallet === me),
      collectionName: l.collection_name,
      slug: l.slug,
      verified: Boolean(l.verified),
    }));
  }
  return { kind: ['pool', 'offers'].includes(kind) ? kind : 'listings', total, page, pages: Math.max(1, Math.ceil(total / lim)), rows };
}
