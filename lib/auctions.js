import { randomUUID } from 'node:crypto';
import { PublicKey, SystemProgram } from '@solana/web3.js';
import { createAssociatedTokenAccountIdempotentInstruction } from '@solana/spl-token';
import { query } from './db';
import { getPrices } from './price';
import { getTokenMeta } from './token-market';
import { quoteFee } from './fees';
import { splitFee } from './fee-math.mjs';
import { centsToRaw, formatTokens } from './token-math.mjs';
import { deployerKeypair, marketKeypair } from './keys';
import { nftTransfer } from './standards/transfer';
import { marketLookupTable } from './market-lut';
import { buildTransaction, getConnection, getLamports, getTokenRaw, sendSignedTransaction, settleSignature, signatureOf, simulateTransaction, explainTxError, transferIx } from './solana';
import { messageHash } from './tx-verify';
import { txLog } from './tx-log';
import {
  MarketError,
  PAUSED,
  collectionById,
  ensureAtaIxs,
  feeIxs,
  finish,
  loadNft,
  marketPublicKey,
  needWallet,
  parseCents,
  release,
  reserve,
  royaltyIxs,
  royaltyOf,
  tokenCtx,
  tokenUsd,
  usdText,
} from './market';

/*
 * Timed auctions.
 *
 *   start    the seller sends the NFT to the market wallet (like a listing) with a starting price in USD and a
 *            length; they also pay 0.01 SOL toward the network costs of finishing it (given back if they cancel)
 *   bid      the bidder locks their bid in $CANDYBOOK plus the fee with the market wallet (like an offer). A bid
 *            must beat the highest by 5% (the first one: the starting price). A bid in the last 5 minutes
 *            pushes the end out to 5 minutes from then, so nobody can snipe it.
 *   cancel   only while nobody has bid: the NFT and the 0.01 SOL go back
 *   end      the server (the deployer wallet pays the network fee) sends the NFT to the highest bidder and pays
 *            the seller from the locked bid: royalty to the creator, the fee (half treasury, half burned), the
 *            rest to the seller. With no bids the NFT goes back to the seller.
 *   outbid   bids that aren't the highest go back to the bidder automatically, as soon as they're beaten.
 *
 * Every bid the server pays back or settles was signed by the bidder when they bid; Candybook never spends
 * anything a user didn't sign for.
 */

export const AUCTION_HOURS = [1, 6, 12, 24, 72, 168];
const STEP_BPS = 500n; // each bid beats the highest by at least 5%
const SNIPE_MINUTES = 5;
const SETTLE_GAS = 10_000_000n; // 0.01 SOL from the seller, for finishing the auction (token accounts, fees)
const BID_GAS = 50_000n; // from each bidder, for sending their bid back if they're outbid
const MIN_SOL = 5_000_000n;
const LIVE = "('PENDING', 'ACTIVE', 'SETTLING')";
const MIN_BID_CENTS = 50;

const ceilDiv = (a, b) => (a + b - 1n) / b;

/** The NFT's running auction (pending, live or being finished), or null. */
export async function auctionOf(asset) {
  const [a] = await query(`SELECT * FROM market_auctions WHERE asset = ? AND status IN ${LIVE} ORDER BY created_at DESC LIMIT 1`, [asset]);
  return a ?? null;
}

async function activeAuction(id) {
  const [a] = await query("SELECT * FROM market_auctions WHERE id = ? AND status = 'ACTIVE'", [String(id ?? '').slice(0, 36)]);
  if (!a) throw new MarketError('That auction is over');
  return a;
}

/** The highest bid (ties: the earliest), or null. */
async function topBid(auctionId) {
  const [b] = await query("SELECT * FROM auction_bids WHERE auction_id = ? AND status IN ('ACTIVE', 'WON') ORDER BY amount_raw DESC, confirmed_at ASC LIMIT 1", [auctionId]);
  return b ?? null;
}

/** The least the next bid can be, in raw tokens at today's price. */
function minNextRaw(a, top, price, decimals) {
  if (top) return ceilDiv(BigInt(top.amount_raw) * (10000n + STEP_BPS), 10000n);
  return centsToRaw(a.start_cents, price, decimals);
}

async function needLamports(wallet, extra) {
  if ((await getLamports(wallet)) < MIN_SOL + extra) throw new MarketError(`Add a little SOL (about ${(Number(MIN_SOL + extra) / 1e9).toFixed(3)}) for the network fees first.`);
}

// ── start / cancel / bid (the user signs) ──

export async function prepareAuction(user, { asset, usd, hours }) {
  const wallet = needWallet(user);
  const cents = parseCents(usd);
  const h = AUCTION_HOURS.includes(Number(hours)) ? Number(hours) : 24;
  const { nft, c } = await loadNft(asset);
  if (await auctionOf(asset)) throw new MarketError('That NFT is already in an auction');
  const [listed] = await query("SELECT 1 FROM market_listings WHERE asset = ? AND status IN ('PENDING', 'ACTIVE') LIMIT 1", [asset]);
  if (listed || nft.owner === marketPublicKey().toBase58()) throw new MarketError('That NFT is listed. Cancel the listing first.');
  if (nft.owner !== wallet) throw new MarketError("That NFT isn't in your wallet");
  if (nft.frozen) throw new MarketError("That NFT is locked and can't be auctioned");
  await needLamports(wallet, SETTLE_GAS);
  const auctionId = randomUUID();
  const move = await nftTransfer(c, { asset, from: wallet, to: marketPublicKey().toBase58(), payer: wallet });
  await query(
    'INSERT INTO market_auctions (id, collection_id, asset, seller_user_id, seller_wallet, name, image, start_cents, hours) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [auctionId, c.id, asset, user.id, wallet, (nft.name || '').slice(0, 64), nft.image ? String(nft.image).slice(0, 500) : null, cents, h]
  );
  const royalty = (await royaltyOf(c, asset).catch(() => ({ bps: Number(c.royalty_bps) }))).bps / 100;
  const length = h < 24 ? `${h} hour${h > 1 ? 's' : ''}` : `${h / 24} day${h > 24 ? 's' : ''}`;
  return finish({
    onError: () => query("UPDATE market_auctions SET status = 'FAILED' WHERE id = ? AND status = 'PENDING'", [auctionId]),
    user,
    c,
    trade: { id: randomUUID(), kind: 'auction', auctionId, asset, usdCents: cents },
    payer: wallet,
    ixs: [...move.ixs, SystemProgram.transfer({ fromPubkey: new PublicKey(wallet), toPubkey: deployerKeypair().publicKey, lamports: SETTLE_GAS })],
    computeUnits: move.computeUnits + 25_000,
    lookupTables: move.lookupTables,
    summary: `Auction ${nft.name || 'this NFT'} for ${length}, starting at ${usdText(cents)}. It waits in the Candybook market wallet. When the auction ends the highest bidder gets it and you get their bid in $CANDYBOOK${royalty ? `, minus the ${royalty}% creator royalty` : ''}; with no bids it comes back to you. You also pay 0.01 SOL toward the network costs of finishing it (you get it back if you cancel). You can cancel until someone bids.`,
  });
}

export async function prepareCancelAuction(user, auctionId) {
  const wallet = needWallet(user);
  const a = await activeAuction(auctionId);
  if (Number(a.seller_user_id) !== Number(user.id) || a.seller_wallet !== wallet) throw new MarketError("That isn't your auction");
  if (a.ends_at && new Date(a.ends_at).getTime() <= Date.now()) throw new MarketError('That auction has ended. It finishes on its own in a minute or two.');
  const [{ n }] = await query(
    "SELECT COUNT(*) AS n FROM auction_bids WHERE auction_id = ? AND (status IN ('ACTIVE', 'WON') OR (status = 'PENDING' AND created_at > UTC_TIMESTAMP() - INTERVAL 3 MINUTE))",
    [a.id]
  );
  if (Number(n)) throw new MarketError("Someone has bid, so the auction can't be cancelled");
  const c = await collectionById(a.collection_id);
  await needLamports(wallet, 0n);
  const id = randomUUID();
  if (!(await reserve('market_auctions', a.id, id, "AND status = 'ACTIVE'"))) throw new MarketError('Someone is bidding right now. Try again in a few minutes.');
  try {
    const move = await nftTransfer(c, { asset: a.asset, from: marketPublicKey().toBase58(), to: a.seller_wallet, payer: wallet });
    return await finish({
      user,
      c,
      trade: { id, kind: 'cancel_auction', auctionId: a.id, asset: a.asset },
      payer: wallet,
      ixs: [...move.ixs, SystemProgram.transfer({ fromPubkey: deployerKeypair().publicKey, toPubkey: new PublicKey(wallet), lamports: SETTLE_GAS })],
      computeUnits: move.computeUnits + 25_000,
      signers: [marketKeypair(), deployerKeypair()],
      lookupTables: move.lookupTables,
      summary: `Cancel the auction of ${a.name || 'this NFT'}. It comes back to your wallet, with the 0.01 SOL you paid toward finishing it.`,
    });
  } catch (e) {
    await release(id);
    throw e;
  }
}

export async function prepareBid(user, { auctionId, usd }) {
  const wallet = needWallet(user);
  const cents = parseCents(usd);
  const a = await activeAuction(auctionId);
  if (a.seller_wallet === wallet) throw new MarketError("That's your own auction");
  if (!a.ends_at || new Date(a.ends_at).getTime() <= Date.now()) throw new MarketError('That auction has ended');
  if (a.reserved_until && new Date(a.reserved_until).getTime() > Date.now()) throw new MarketError('The seller is changing this auction. Try again in a few minutes.');
  const c = await collectionById(a.collection_id);
  if (c.suspended) throw new MarketError(PAUSED);
  const [meta, prices, top] = await Promise.all([getTokenMeta(), getPrices({ fresh: true }), topBid(a.id)]);
  const amountRaw = centsToRaw(cents, prices.token, meta.decimals);
  const least = minNextRaw(a, top, prices.token, meta.decimals);
  if (amountRaw < least) {
    const leastCents = Math.ceil((Number(least) / 10 ** meta.decimals) * prices.token * 100);
    throw new MarketError(`${top ? 'Beat the highest bid by at least 5%' : 'Bid at least the starting price'}: ${usdText(Math.max(leastCents, MIN_BID_CENTS))} or more.`);
  }
  const { mint, program, ata } = tokenCtx(meta);
  const from = new PublicKey(wallet);
  const fee = await quoteFee(from);
  const split = splitFee(amountRaw, fee.feeBps);
  const total = amountRaw + split.fee;
  const bal = await getTokenRaw(wallet, meta.mint, meta.tokenProgram);
  if (bal < total) {
    const shortUsd = (Number(total - bal) / 10 ** meta.decimals) * prices.token;
    return { needTopUp: { cents: Math.max(100, Math.ceil(shortUsd * 100) + 1) } };
  }
  await needLamports(wallet, BID_GAS);
  const market = marketPublicKey();
  const marketAta = ata(market.toBase58());
  const bidId = randomUUID();
  await query(
    'INSERT INTO auction_bids (id, auction_id, user_id, wallet, usd_cents, amount_raw, fee_bps, fee_raw, holder) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [bidId, a.id, user.id, wallet, cents, amountRaw.toString(), fee.feeBps, split.fee.toString(), fee.holder ? 1 : 0]
  );
  const sym = `$${meta.symbol}`;
  return finish({
    onError: () => query("UPDATE auction_bids SET status = 'FAILED' WHERE id = ? AND status = 'PENDING'", [bidId]),
    user,
    c,
    trade: { id: randomUUID(), kind: 'bid', auctionId: a.id, bidId, asset: a.asset, usdCents: cents, priceRaw: amountRaw, feeBps: fee.feeBps, feeRaw: split.fee, holder: fee.holder },
    payer: wallet,
    ixs: [
      createAssociatedTokenAccountIdempotentInstruction(from, marketAta, market, mint, program),
      await transferIx(ata(wallet), mint, marketAta, from, total, meta.decimals, program),
      SystemProgram.transfer({ fromPubkey: from, toPubkey: deployerKeypair().publicKey, lamports: BID_GAS }),
    ],
    computeUnits: 80_000,
    summary: `Bid ${formatTokens(amountRaw, meta.decimals, 2)} ${sym} (≈ ${usdText(cents)} now) on ${a.name || 'this NFT'}, plus the ${fee.feeBps / 100}% fee. ${formatTokens(total, meta.decimals, 2)} ${sym} wait in the Candybook market wallet: if you win, the NFT comes to your wallet when the auction ends; if someone outbids you, it all comes back automatically.`,
  });
}
/** market.confirmTrade, for auction trades that landed. */
export async function onAuctionTrade(t) {
  const clear = 'reserved_by = NULL, reserved_until = NULL';
  if (t.kind === 'auction') {
    // The clock starts once the NFT is in the market wallet.
    await query(`UPDATE market_auctions SET status = 'ACTIVE', ends_at = UTC_TIMESTAMP() + INTERVAL hours HOUR, ${clear} WHERE id = ? AND status = 'PENDING'`, [t.auction_id]);
    return;
  }
  if (t.kind === 'cancel_auction') {
    await query(`UPDATE market_auctions SET status = 'CANCELLED', ${clear} WHERE id = ?`, [t.auction_id]);
    return;
  }
  if (t.kind !== 'bid') return;
  const [prev] = await query("SELECT * FROM auction_bids WHERE auction_id = ? AND status = 'ACTIVE' ORDER BY amount_raw DESC, confirmed_at ASC LIMIT 1", [t.auction_id]);
  await query("UPDATE auction_bids SET status = 'ACTIVE', confirmed_at = UTC_TIMESTAMP(3) WHERE id = ? AND status IN ('PENDING', 'FAILED')", [t.bid_id]);
  // A bid near the end gives everyone else 5 more minutes.
  await query(
    `UPDATE market_auctions SET ends_at = UTC_TIMESTAMP() + INTERVAL ${SNIPE_MINUTES} MINUTE
     WHERE id = ? AND status = 'ACTIVE' AND ends_at < UTC_TIMESTAMP() + INTERVAL ${SNIPE_MINUTES} MINUTE`,
    [t.auction_id]
  );
  notifyBid(t, prev).catch(() => undefined);
}

async function notifyBid(t, prev) {
  const { notify } = await import('./notifications');
  const [a] = await query('SELECT * FROM market_auctions WHERE id = ?', [t.auction_id]);
  const [b] = await query('SELECT * FROM auction_bids WHERE id = ?', [t.bid_id]);
  if (!a || !b) return;
  const top = await topBid(a.id);
  const usd = usdText(b.usd_cents);
  await notify(a.seller_user_id, {
    kind: 'bid',
    group: `bid:${a.id}`,
    title: (n) => (n === 1 ? `New bid on ${a.name || 'your NFT'}: ${usd}` : `${n} new bids on ${a.name || 'your NFT'}`),
    body: (n) => (n === 1 ? 'Your auction is going. The highest bid wins when it ends.' : `Latest: ${usd}.`),
    url: `/nft/${a.asset}`,
    image: a.image,
  });
  // The one who was highest before (if this bid beat them), or this bidder when someone got there first.
  const loser = top?.id === b.id ? prev : b;
  if (loser && loser.wallet !== top?.wallet) {
    await notify(loser.user_id, {
      kind: 'outbid',
      group: `outbid:${a.id}`,
      title: `You were outbid on ${a.name || 'an NFT'}`,
      body: 'Your bid is on its way back to your wallet. Bid again before the auction ends.',
      url: `/nft/${a.asset}`,
      image: a.image,
    });
  }
}

// ── reads ──

function bidView(b, toUsd, me) {
  return { id: b.id, wallet: b.wallet, usd: toUsd(b.amount_raw), usdThen: b.usd_cents / 100, status: b.status, mine: Boolean(me && b.wallet === me), at: b.confirmed_at ?? b.created_at };
}

/** One NFT's auction for its page, or null. */
export async function auctionView(asset, me, ctx = null) {
  const a = await auctionOf(asset);
  if (!a || a.status === 'PENDING') return null;
  const { meta, toUsd } = ctx ?? (await tokenUsd());
  const prices = await getPrices().catch(() => null);
  const bids = await query("SELECT * FROM auction_bids WHERE auction_id = ? AND status IN ('ACTIVE', 'WON', 'REFUNDING', 'REFUNDED') ORDER BY amount_raw DESC, confirmed_at ASC LIMIT 20", [a.id]);
  const top = bids.find((b) => b.status === 'ACTIVE' || b.status === 'WON') ?? null;
  const least = prices?.token ? minNextRaw(a, top, prices.token, meta.decimals) : null;
  return {
    id: a.id,
    seller: a.seller_wallet,
    mine: Boolean(me && a.seller_wallet === me),
    status: a.status,
    startUsd: a.start_cents / 100,
    endsAt: a.ends_at,
    bids: bids.length,
    top: top ? { ...bidView(top, toUsd, me), tokens: formatTokens(BigInt(top.amount_raw), meta.decimals, 2) } : null,
    minNextUsd: least != null ? Math.max(MIN_BID_CENTS, Math.ceil(toUsd(least) * 100)) / 100 : a.start_cents / 100,
    history: bids.slice(0, 10).map((b) => bidView(b, toUsd, me)),
    busy: Boolean(a.reserved_until && new Date(a.reserved_until).getTime() > Date.now()),
  };
}

function cardView(a, toUsd, me) {
  return {
    id: a.id,
    asset: a.asset,
    name: a.name,
    image: a.image,
    startUsd: a.start_cents / 100,
    topUsd: a.top_raw != null ? toUsd(a.top_raw) : null,
    bids: Number(a.bids ?? 0),
    endsAt: a.ends_at,
    status: a.status,
    mine: Boolean(me && a.seller_wallet === me),
    collectionName: a.collection_name,
    slug: a.slug,
  };
}

const CARD_SQL = `SELECT a.*, c.name AS collection_name, c.slug,
    (SELECT MAX(b.amount_raw) FROM auction_bids b WHERE b.auction_id = a.id AND b.status IN ('ACTIVE', 'WON')) AS top_raw,
    (SELECT COUNT(*) FROM auction_bids b WHERE b.auction_id = a.id AND b.status IN ('ACTIVE', 'WON', 'REFUNDING', 'REFUNDED')) AS bids
  FROM market_auctions a JOIN collections c ON c.id = a.collection_id`;

/** Live auctions: of one collection, or everywhere (ending soonest first). */
export async function liveAuctions({ collectionId = null, me = null, page = 1, limit = 12 } = {}) {
  const { toUsd } = await tokenUsd();
  const lim = Math.min(48, Math.max(1, Number(limit) || 12));
  const off = (Math.max(1, Number(page) || 1) - 1) * lim;
  const where = `a.status IN ('ACTIVE', 'SETTLING') AND c.suspended = 0${collectionId ? ' AND a.collection_id = ?' : ''}`;
  const args = collectionId ? [collectionId] : [];
  const [[{ n }], rows] = await Promise.all([
    query(`SELECT COUNT(*) AS n FROM market_auctions a JOIN collections c ON c.id = a.collection_id WHERE ${where}`, args),
    query(`${CARD_SQL} WHERE ${where} ORDER BY a.ends_at ASC LIMIT ${lim} OFFSET ${off}`, args),
  ]);
  return { total: Number(n), page: Math.max(1, Number(page) || 1), pages: Math.max(1, Math.ceil(Number(n) / lim)), rows: rows.map((a) => cardView(a, toUsd, me)) };
}

/** The wallet's running auctions and the auctions it's bidding in. */
export async function myAuctions(wallet) {
  if (!wallet) return { auctions: [], bids: [] };
  const { toUsd } = await tokenUsd();
  const [mine, bidding] = await Promise.all([
    query(`${CARD_SQL} WHERE a.seller_wallet = ? AND a.status IN ('ACTIVE', 'SETTLING') ORDER BY a.ends_at ASC LIMIT 100`, [wallet]),
    query(
      `${CARD_SQL} WHERE a.status IN ('ACTIVE', 'SETTLING') AND a.id IN (SELECT DISTINCT auction_id FROM auction_bids WHERE wallet = ? AND status = 'ACTIVE') ORDER BY a.ends_at ASC LIMIT 100`,
      [wallet]
    ),
  ]);
  const myTop = await Promise.all(bidding.map((a) => topBid(a.id)));
  return {
    auctions: mine.map((a) => cardView(a, toUsd, wallet)),
    bids: bidding.map((a, i) => ({ ...cardView(a, toUsd, wallet), leading: myTop[i]?.wallet === wallet })),
  };
}

// ── the server's side: finishing auctions and sending back outbid bids ──

const waitUntil = new Map(); // auction / bid id -> don't retry before

/** Builds and signs a server transaction (deployer pays), with the market lookup table if it's too big. */
async function serverTx(ixs, computeUnits, lookupTables = []) {
  const deployer = deployerKeypair();
  let last;
  for (const lut of [false, true]) {
    try {
      const tables = lut ? [...lookupTables, await marketLookupTable()] : lookupTables;
      const built = await buildTransaction({ payer: deployer.publicKey, instructions: ixs, computeUnits, signers: [deployer, marketKeypair()], lookupTables: tables });
      if (Buffer.from(built.transaction, 'base64').length <= 1232) return built;
      last = new Error('Transaction too large');
    } catch (e) {
      last = e;
      if (!/too large|overrun|encoding|RangeError/i.test(String(e?.message ?? e))) break;
    }
  }
  throw last;
}

/** Sends it; 'confirmed' | 'failed' | 'pending' (couldn't tell yet: checked again later). */
async function sendServerTx(built) {
  const signature = signatureOf(built.transaction);
  try {
    await sendSignedTransaction(built.transaction, deployerKeypair().publicKey.toBase58());
    return 'confirmed';
  } catch {
    const state = await settleSignature(signature, built.lastValidBlockHeight).catch(() => 'pending');
    return state === 'confirmed' ? 'confirmed' : state === 'failed' || state === 'expired' ? 'failed' : 'pending';
  }
}

// Outbid bids

async function refundDone(b) {
  await query("UPDATE auction_bids SET status = 'REFUNDED', reserved_until = NULL WHERE id = ? AND status = 'REFUNDING'", [b.id]);
  const meta = await getTokenMeta();
  const back = BigInt(b.amount_raw) + BigInt(b.fee_raw);
  await txLog({ userId: b.user_id, kind: 'MARKET', refId: b.id, stage: 'bid-refund', ok: true, message: `Outbid: ${formatTokens(back, meta.decimals, 2)} $${meta.symbol} sent back`, details: { signature: b.refund_sig } });
}

async function refundRetry(b) {
  await query("UPDATE auction_bids SET status = 'ACTIVE', refund_sig = NULL, reserved_until = NULL WHERE id = ? AND status = 'REFUNDING'", [b.id]);
}

async function refundBid(b) {
  const meta = await getTokenMeta();
  const { mint, program, ata } = tokenCtx(meta);
  const deployer = deployerKeypair();
  const owner = new PublicKey(b.wallet);
  const back = BigInt(b.amount_raw) + BigInt(b.fee_raw);
  const built = await serverTx(
    [
      createAssociatedTokenAccountIdempotentInstruction(deployer.publicKey, ata(b.wallet), owner, mint, program),
      await transferIx(ata(marketPublicKey().toBase58()), mint, ata(b.wallet), marketPublicKey(), back, meta.decimals, program),
    ],
    80_000
  );
  const signature = signatureOf(built.transaction);
  // Marked first, so a crash after sending can't pay it back twice.
  const r = await query(
    "UPDATE auction_bids SET status = 'REFUNDING', refund_sig = ?, reserved_until = UTC_TIMESTAMP() + INTERVAL 5 MINUTE WHERE id = ? AND status = 'ACTIVE'",
    [signature, b.id]
  );
  if (!r.affectedRows) return;
  const state = await sendServerTx(built);
  if (state === 'confirmed') await refundDone({ ...b, refund_sig: signature });
  else if (state === 'failed') {
    await refundRetry(b);
    throw new Error('Refund transaction failed');
  }
}

/** Bids no longer in the running: beaten while the auction is live, or any bid but the winner once it's over. */
async function dueRefunds() {
  return query(
    `SELECT b.* FROM auction_bids b JOIN market_auctions a ON a.id = b.auction_id
     WHERE b.status = 'ACTIVE' AND (
       a.status IN ('SOLD', 'ENDED', 'CANCELLED', 'FAILED')
       OR (a.status = 'ACTIVE' AND EXISTS (
         SELECT 1 FROM auction_bids h WHERE h.auction_id = b.auction_id AND h.status = 'ACTIVE' AND h.id <> b.id
           AND (h.amount_raw > b.amount_raw OR (h.amount_raw = b.amount_raw AND h.confirmed_at < b.confirmed_at)))))
     ORDER BY b.updated_at LIMIT 20`
  );
}

// Finishing

async function settleDone(a, info, signature) {
  const r = await query(`UPDATE market_auctions SET status = ?, reserved_by = NULL, reserved_until = NULL, settle_error = NULL WHERE id = ? AND status = 'SETTLING'`, [info.bidId ? 'SOLD' : 'ENDED', a.id]);
  if (!r.affectedRows) return;
  const { notify } = await import('./notifications');
  if (!info.bidId) {
    await txLog({ userId: a.seller_user_id, kind: 'MARKET', refId: a.id, stage: 'auction-ended', ok: true, message: `Auction ended with no bids: ${a.asset} returned`, details: { signature } });
    await notify(a.seller_user_id, { kind: 'auction', title: `Your auction of ${a.name || 'your NFT'} ended with no bids`, body: "It's back in your wallet.", url: `/nft/${a.asset}`, image: a.image });
    return;
  }
  const [b] = await query('SELECT * FROM auction_bids WHERE id = ?', [info.bidId]);
  await query("UPDATE auction_bids SET status = 'WON' WHERE id = ?", [b.id]);
  // Booked as a sale, so it counts in sales, volume, leaderboards and the creator's stats.
  await query(
    `INSERT INTO market_trades (id, kind, collection_id, auction_id, bid_id, asset, user_id, wallet, counterparty, status, usd_cents, price_raw,
       royalty_raw, fee_bps, fee_raw, fee_treasury_raw, fee_burn_raw, holder, message_hash, signature, confirmed_at)
     VALUES (?, 'buy', ?, ?, ?, ?, ?, ?, ?, 'CONFIRMED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
    [randomUUID(), a.collection_id, a.id, b.id, a.asset, b.user_id, b.wallet, a.seller_wallet, b.usd_cents, b.amount_raw, info.royaltyRaw, b.fee_bps, b.fee_raw, info.treasuryRaw, info.burnRaw, b.holder, signature.slice(0, 64), signature]
  );
  if (BigInt(b.fee_raw) > 0n) {
    await query(
      `INSERT IGNORE INTO fee_ledger (tx_signature, kind, payer_wallet, gross_raw, fee_bps, fee_raw, treasury_raw, burn_raw, holder)
       VALUES (?, 'sale', ?, ?, ?, ?, ?, ?, ?)`,
      [signature, b.wallet, b.amount_raw, b.fee_bps, b.fee_raw, info.treasuryRaw, info.burnRaw, b.holder]
    ).catch(() => undefined);
  }
  await txLog({ userId: b.user_id, kind: 'MARKET', refId: a.id, stage: 'auction-sold', ok: true, message: `Auction won: ${a.asset}`, details: { signature } });
  const usd = usdText(b.usd_cents);
  await notify(a.seller_user_id, { kind: 'sold', title: `${a.name || 'Your NFT'} sold at auction for ${usd}`, body: 'The payment is in your wallet.', url: `/nft/${a.asset}`, image: a.image });
  await notify(b.user_id, { kind: 'won', title: `You won the auction for ${a.name || 'an NFT'}`, body: `Your bid of ${usd} won. It's in your wallet.`, url: `/nft/${a.asset}`, image: a.image });
}

async function settleRetry(a, error) {
  await query("UPDATE market_auctions SET status = 'ACTIVE', settle_sig = NULL, settle_info = NULL, reserved_by = NULL, reserved_until = NULL, settle_error = ? WHERE id = ? AND status = 'SETTLING'", [
    String(error ?? '').slice(0, 500),
    a.id,
  ]);
}

async function settle(a) {
  // Bids that were signed but haven't landed yet still count: wait for them.
  const [pending] = await query("SELECT 1 FROM market_trades WHERE auction_id = ? AND kind = 'bid' AND status = 'PENDING' LIMIT 1", [a.id]);
  if (pending) return false;
  const lock = randomUUID();
  const r = await query(
    "UPDATE market_auctions SET status = 'SETTLING', reserved_by = ?, reserved_until = UTC_TIMESTAMP() + INTERVAL 10 MINUTE WHERE id = ? AND status = 'ACTIVE' AND ends_at <= UTC_TIMESTAMP()",
    [lock, a.id]
  );
  if (!r.affectedRows) return false;
  try {
    const c = await collectionById(a.collection_id).catch(async () => {
      const [x] = await query('SELECT * FROM collections WHERE id = ?', [a.collection_id]);
      return x;
    });
    const top = await topBid(a.id);
    const deployer = deployerKeypair().publicKey;
    const market = marketPublicKey();
    let built;
    let info;
    if (!top) {
      const move = await nftTransfer(c, { asset: a.asset, from: market.toBase58(), to: a.seller_wallet, payer: deployer.toBase58(), rentTo: deployer.toBase58() });
      built = await serverTx(move.ixs, move.computeUnits + 20_000, move.lookupTables);
      info = { bidId: null };
    } else {
      const meta = await getTokenMeta();
      const { mint, program, ata } = tokenCtx(meta);
      const marketAta = ata(market.toBase58());
      const amountRaw = BigInt(top.amount_raw);
      const feeSplit = splitFee(BigInt(top.fee_raw), 10000); // the locked fee: half treasury, half burned
      const lean = Boolean(Number(c.external));
      const roy = await royaltyOf(c, a.asset);
      const royalty = await royaltyIxs(roy, { from: marketAta, authority: market, payer: deployer, priceRaw: amountRaw, meta, lean });
      const move = await nftTransfer(c, { asset: a.asset, from: market.toBase58(), to: top.wallet, payer: deployer.toBase58(), rentTo: deployer.toBase58() });
      const ixs = [
        ...move.ixs,
        ...(await ensureAtaIxs(deployer, a.seller_wallet, meta, lean)),
        await transferIx(marketAta, mint, ata(a.seller_wallet), market, amountRaw - royalty.royaltyRaw, meta.decimals, program),
        ...royalty.ixs,
        ...(await feeIxs({ meta, from: marketAta, authority: market, treasuryRaw: feeSplit.treasury, burnRaw: feeSplit.burn })),
      ];
      built = await serverTx(ixs, move.computeUnits + 160_000, move.lookupTables);
      info = { bidId: top.id, royaltyRaw: royalty.royaltyRaw.toString(), treasuryRaw: feeSplit.treasury.toString(), burnRaw: feeSplit.burn.toString() };
    }
    const sim = await simulateTransaction(built.transaction);
    if (!sim.ok) throw new Error(explainTxError(sim.err, sim.logs));
    const signature = signatureOf(built.transaction);
    await query('UPDATE market_auctions SET settle_sig = ?, settle_info = ?, winner_bid_id = ? WHERE id = ?', [signature, JSON.stringify(info), info.bidId, a.id]);
    const state = await sendServerTx(built);
    if (state === 'confirmed') await settleDone(a, info, signature);
    else if (state === 'failed') throw new Error('The transaction failed');
    // 'pending': checked again by checkSent() once the hold has passed
    return true;
  } catch (e) {
    await settleRetry(a, e.message);
    throw e;
  }
}

/** Transactions whose outcome wasn't known when they were sent: after the hold, their status is final. */
async function checkSent() {
  const final = async (sig) => {
    const state = await settleSignature(sig, null, 0).catch(() => 'pending');
    if (state !== 'pending') return state;
    const { value } = await getConnection().getSignatureStatuses([sig], { searchTransactionHistory: true });
    return value[0] ? (value[0].err ? 'failed' : 'confirmed') : 'failed';
  };
  const auctions = await query("SELECT * FROM market_auctions WHERE status = 'SETTLING' AND settle_sig IS NOT NULL AND reserved_until < UTC_TIMESTAMP() LIMIT 5");
  for (const a of auctions) {
    const state = await final(a.settle_sig);
    if (state === 'confirmed') await settleDone(a, JSON.parse(a.settle_info || '{}'), a.settle_sig);
    else await settleRetry(a, 'The transaction never landed');
  }
  // Locked by a run that stopped before sending: free it.
  await query("UPDATE market_auctions SET status = 'ACTIVE', reserved_by = NULL, reserved_until = NULL WHERE status = 'SETTLING' AND settle_sig IS NULL AND reserved_until < UTC_TIMESTAMP()");
  const bids = await query("SELECT * FROM auction_bids WHERE status = 'REFUNDING' AND reserved_until < UTC_TIMESTAMP() LIMIT 10");
  for (const b of bids) {
    const state = await final(b.refund_sig);
    if (state === 'confirmed') await refundDone(b);
    else await refundRetry(b);
  }
}

/** Launch worker: finish one auction that ended and send back one outbid bid per call. True if it did work. */
export async function auctionsTick() {
  let busy = false;
  await checkSent().catch((e) => console.error('[auctions] check', e.message));
  const now = Date.now();
  const due = await query("SELECT * FROM market_auctions WHERE status = 'ACTIVE' AND ends_at <= UTC_TIMESTAMP() ORDER BY ends_at LIMIT 10");
  const a = due.find((x) => (waitUntil.get(x.id) ?? 0) <= now);
  if (a) {
    try {
      if (await settle(a)) busy = true;
      waitUntil.delete(a.id);
    } catch (e) {
      console.error('[auctions] settle', a.id, e.message);
      waitUntil.set(a.id, now + 2 * 60_000);
      await txLog({ userId: a.seller_user_id, kind: 'MARKET', refId: a.id, stage: 'auction-settle', ok: false, message: `Finishing the auction failed: ${e.message}`.slice(0, 500) });
      import('./ops').then((m) => m.reportError(e, { where: 'finishing an auction' })).catch(() => undefined);
    }
  }
  const refunds = await dueRefunds();
  const b = refunds.find((x) => (waitUntil.get(x.id) ?? 0) <= now);
  if (b) {
    try {
      await refundBid(b);
      waitUntil.delete(b.id);
      busy = true;
    } catch (e) {
      console.error('[auctions] refund', b.id, e.message);
      waitUntil.set(b.id, now + 2 * 60_000);
      await txLog({ userId: b.user_id, kind: 'MARKET', refId: b.id, stage: 'bid-refund', ok: false, message: `Sending back an outbid bid failed: ${e.message}`.slice(0, 500) });
    }
  }
  if (waitUntil.size > 2000) waitUntil.clear();
  return busy;
}
