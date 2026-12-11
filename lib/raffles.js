import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PublicKey, SystemProgram } from '@solana/web3.js';
import {
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createBurnCheckedInstruction,
  getAssociatedTokenAddressSync,
  unpackMint,
} from '@solana/spl-token';
import { getPool, query } from './db';
import { getSettings } from './settings';
import { getPrices } from './price';
import { getTokenMeta } from './token-market';
import { quoteFee } from './fees';
import { splitFee } from './fee-math.mjs';
import { centsToRaw, formatSol, formatTokens, parseTokenAmount } from './token-math.mjs';
import { raffleKeypair, treasuryPublicKey } from './keys';
import { loadNft, MarketError } from './market';
import { nftTransfer as rawNftTransfer } from './standards/transfer';
import { ExternalError } from './standards/external';
import { holdsCollection, rawAsset } from './das';
import { isAdmin } from './admin';
import { isAddress } from './collection-rules.mjs';
import { messageHash } from './tx-verify';
import { txLog } from './tx-log';
import {
  buildTransaction,
  explainTxError,
  findByReference,
  getConnection,
  getLamports,
  getTokenRaw,
  isWalletAddress,
  pastValidity,
  sendSignedTransaction,
  simulateTransaction,
  tokenProgramId,
  transferIx,
} from './solana';

/*
 * Raffles. Anyone puts up a prize (an NFT, SOL or a token) and sells tickets; the winners are drawn
 * provably fairly when the raffle ends or sells out.
 *
 *   create    the creator sends the prize to the RAFFLE wallet (Candybook's raffle escrow)
 *   buy       a buyer pays tickets (priced in USD) in $CANDYBOOK + the usual fee into the RAFFLE wallet
 *   draw      (worker) at the end: no tickets → UNSOLD; under the minimum → REFUND; else winners → DRAWN
 *   deliver   (worker) each winner's prize is sent to them, paid from the SOL the creator put in per winner
 *   proceeds  the creator takes the ticket money; the fee goes to the treasury and the burn, like any sale
 *   refund    REFUND: a buyer takes back everything they paid (fee included)
 *   reclaim   UNSOLD / REFUND / CANCELLED: the creator takes the prize back
 *
 * Every transaction is built here, co-signed by the RAFFLE wallet when it pays out, and paid for (network
 * fee) by whoever asked for it. Draw fairness: a random seed is made when the raffle is created and only its
 * SHA-256 hash is shown; at the draw it's mixed with a Solana block hash from after the end, then revealed,
 * so anyone can recompute the winners (see winnersFor).
 */

export class RaffleError extends Error {}

export const RAFFLE_LIMITS = {
  minTicketCents: 10, // $0.10
  maxTicketCents: 1_000_000, // $10,000
  minTickets: 2,
  maxTickets: 10_000,
  maxWinners: 10,
  minHours: 1,
  maxHours: 14 * 24,
  maxOpenPerCreator: 20,
  minSolPerWinner: 10_000_000n, // 0.01 SOL: keeps the raffle wallet's balance valid between payouts
};

const HOLD_MS = 3 * 60_000;

/**
 * SOL the creator pays per winner when the raffle starts, so each prize is sent to its winner
 * automatically after the draw: the network fee, plus the winner's token account (token prizes and
 * NFTs that need one), which the winner keeps.
 */
function gasPerWinner(kind, standard) {
  if (kind === 'token') return 2_200_000n; // token account + fee
  if (kind === 'nft' && standard !== 'core' && standard !== 'compressed') return 4_200_000n; // token account (+ record for programmable NFTs) + fee
  return 100_000n; // SOL, Core and compressed NFTs: the fee only
}
const MIN_SOL = 5_000_000n; // network fee + a token account the first time
const STALE_SECONDS = 20;
const OPEN_DRAW_STATES = ['ACTIVE'];

export const raffleWallet = () => raffleKeypair().publicKey;

const usdText = (cents) => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plural = (n, w) => `${Number(n).toLocaleString('en-US')} ${w}${Number(n) === 1 ? '' : 's'}`;

function needWallet(user) {
  if (!isWalletAddress(user?.wallet_address)) throw new RaffleError('Sign in with a Solana wallet first');
  return user.wallet_address;
}

async function needSol(wallet, extra = 0n) {
  if ((await getLamports(wallet)) < MIN_SOL + extra) throw new RaffleError('Add a little SOL (about 0.005) for the network fee first.');
}

const ataOf = (mint, owner, program) => getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(owner), true, program);

/** Mint facts for a token prize: { mint, program, decimals, symbol, name, image }. */
async function tokenInfo(mint) {
  if (!isAddress(mint)) throw new RaffleError('Enter the token’s mint address');
  const meta = await getTokenMeta();
  if (mint === meta.mint) return { mint, program: meta.tokenProgram, decimals: meta.decimals, symbol: meta.symbol, name: `$${meta.symbol}`, image: null };
  const info = await getConnection().getAccountInfo(new PublicKey(mint));
  if (!info || (!info.owner.equals(TOKEN_PROGRAM_ID) && !info.owner.equals(TOKEN_2022_PROGRAM_ID))) throw new RaffleError("That address isn't a token");
  const decimals = unpackMint(new PublicKey(mint), info, info.owner).decimals;
  if (decimals === 0) throw new RaffleError('That looks like an NFT. Pick it as an NFT prize instead.');
  let symbol = '';
  let name = '';
  let image = null;
  try {
    const a = await rawAsset(mint);
    symbol = String(a?.content?.metadata?.symbol || a?.token_info?.symbol || '').slice(0, 12);
    name = String(a?.content?.metadata?.name || '').slice(0, 60);
    image = a?.content?.links?.image || a?.content?.files?.[0]?.uri || null;
  } catch {
    // the index doesn't know it: show the address
  }
  return { mint, program: info.owner.toBase58(), decimals, symbol: symbol || `${mint.slice(0, 4)}…`, name: name || symbol || `Token ${mint.slice(0, 4)}…${mint.slice(-4)}`, image };
}

function parseCents(v) {
  const usd = Number(v);
  if (!Number.isFinite(usd)) throw new RaffleError('Enter a ticket price in USD');
  const cents = Math.round(usd * 100);
  if (cents < RAFFLE_LIMITS.minTicketCents) throw new RaffleError('The lowest ticket price is $0.10');
  if (cents > RAFFLE_LIMITS.maxTicketCents) throw new RaffleError('The highest ticket price is $10,000');
  return cents;
}

const int = (v) => (v === '' || v == null ? null : Math.round(Number(v)));

// ── building, recording and sending transactions ──

/** Moves an NFT (any standard); a third-party NFT that can't move becomes a readable error. */
async function nftTransfer(c, args) {
  try {
    return await rawNftTransfer(c, args);
  } catch (e) {
    if (e instanceof ExternalError) throw new RaffleError(e.message);
    throw e;
  }
}

async function record({ raffleId, kind, user, wallet, entryId = null, place = null, built }) {
  const id = randomUUID();
  await query(
    `INSERT INTO raffle_txs (id, raffle_id, kind, user_id, wallet, entry_id, place, message_hash, reference, last_valid)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, raffleId, kind, user.id, wallet, entryId, place, messageHash(built.transaction), built.reference, built.lastValidBlockHeight ?? null]
  );
  return id;
}

/** Builds and simulates; returns the built transaction or throws a readable RaffleError. */
async function build({ user, raffleId, kind, payer, ixs, computeUnits, signers = [], lookupTables = [] }) {
  let built;
  try {
    built = await buildTransaction({ payer: new PublicKey(payer), instructions: ixs, computeUnits, signers, lookupTables, reference: true });
  } catch (e) {
    await txLog({ userId: user.id, kind: 'RAFFLE', refId: raffleId, stage: `build-${kind}`, ok: false, message: String(e?.message ?? e) });
    throw new RaffleError(/too large|overrun|encoding|RangeError/i.test(String(e?.message)) ? "This needs a bigger transaction than Solana allows." : "Couldn't build the transaction. Try again.");
  }
  if (Buffer.from(built.transaction, 'base64').length > 1232) throw new RaffleError('This needs a bigger transaction than Solana allows.');
  const sim = await simulateTransaction(built.transaction);
  if (!sim.ok) {
    const msg = explainTxError(sim.err, sim.logs);
    await txLog({ userId: user.id, kind: 'RAFFLE', refId: raffleId, stage: `simulate-${kind}`, ok: false, message: msg, details: { err: sim.err, logs: sim.logs.slice(-20) } });
    throw new RaffleError(msg);
  }
  return built;
}

/** Moves `raw` of a token from the raffle wallet (or `from`) to `to`, creating `to`'s account if needed. */
async function tokenMoveIxs({ mint, program, decimals, from, to, payer, raw }) {
  const prog = tokenProgramId(program);
  const m = new PublicKey(mint);
  const dest = ataOf(mint, to, prog);
  return [
    createAssociatedTokenAccountIdempotentInstruction(new PublicKey(payer), dest, new PublicKey(to), m, prog),
    await transferIx(ataOf(mint, from, prog), m, dest, new PublicKey(from), raw, decimals, prog),
  ];
}

// ── reads ──

async function getRaffle(id) {
  const [r] = await query('SELECT * FROM raffles WHERE id = ?', [String(id ?? '').slice(0, 36)]);
  if (!r) throw new RaffleError('Raffle not found');
  return r;
}

/** Live phase from the row: live, ended (waiting for the draw), drawn, refund, unsold, cancelled, pending, failed. */
function phaseOf(r) {
  if (r.status === 'ACTIVE') {
    const over = new Date(r.ends_at).getTime() <= Date.now() || Number(r.sold) >= Number(r.max_tickets);
    return over ? 'drawing' : 'live';
  }
  return String(r.status).toLowerCase();
}

function prizeText(r) {
  if (r.prize_kind === 'nft') return r.prize_name;
  if (r.prize_kind === 'sol') return `${formatSol(BigInt(r.prize_raw), 4)} SOL`;
  return `${formatTokens(BigInt(r.prize_raw), Number(r.prize_decimals), 2)} ${r.prize_symbol}`;
}

function cardView(r) {
  return {
    id: r.id,
    title: r.title,
    prizeKind: r.prize_kind,
    prize: prizeText(r),
    image: r.prize_image,
    winners: Number(r.winners),
    ticketUsd: Number(r.ticket_cents) / 100,
    sold: Number(r.sold),
    maxTickets: Number(r.max_tickets),
    minTickets: r.min_tickets == null ? null : Number(r.min_tickets),
    endsAt: r.ends_at,
    phase: phaseOf(r),
    creator: r.creator_wallet,
    gated: Boolean(r.gate_collection),
    gateName: r.gate_name,
  };
}

const TABS = {
  live: "r.status = 'ACTIVE' AND r.ends_at > UTC_TIMESTAMP() AND r.sold < r.max_tickets",
  ended: "(r.status IN ('DRAWN', 'REFUND', 'UNSOLD') OR (r.status = 'ACTIVE' AND (r.ends_at <= UTC_TIMESTAMP() OR r.sold >= r.max_tickets)))",
};
const SORTS = {
  ending: 'r.ends_at ASC',
  new: 'r.created_at DESC',
  price: 'r.ticket_cents ASC',
  popular: 'r.sold DESC, r.ends_at ASC',
};

/** Browsing: tab live | ended | mine (created) | tickets (entered), kind nft | sol | token, 20 a page. */
export async function listRaffles({ tab = 'live', page = 1, limit = 20, sort = 'ending', kind = '', user = null } = {}) {
  const where = ['r.hidden = 0'];
  const args = [];
  if (tab === 'mine') {
    if (!user) return { raffles: [], total: 0, page, pages: 0 };
    where.length = 0;
    where.push("r.creator_user_id = ? AND r.status NOT IN ('PENDING', 'FAILED')");
    args.push(user.id);
  } else if (tab === 'tickets') {
    if (!user?.wallet_address) return { raffles: [], total: 0, page, pages: 0 };
    where.push("r.id IN (SELECT raffle_id FROM raffle_entries WHERE wallet = ? AND status = 'CONFIRMED')");
    args.push(user.wallet_address);
  } else {
    where.push(TABS[tab] ?? TABS.live);
  }
  if (['nft', 'sol', 'token'].includes(kind)) {
    where.push('r.prize_kind = ?');
    args.push(kind);
  }
  const order = tab === 'ended' || tab === 'mine' || tab === 'tickets' ? 'r.ends_at DESC' : SORTS[sort] ?? SORTS.ending;
  const lim = Math.min(50, Math.max(1, Number(limit) || 20));
  const pg = Math.max(1, Number(page) || 1);
  const [rows, [{ n }]] = await Promise.all([
    query(`SELECT r.* FROM raffles r WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ${lim} OFFSET ${(pg - 1) * lim}`, args),
    query(`SELECT COUNT(*) AS n FROM raffles r WHERE ${where.join(' AND ')}`, args),
  ]);
  return { raffles: rows.map(cardView), total: Number(n), page: pg, pages: Math.ceil(Number(n) / lim) };
}

/** One raffle with its entries, winners, the fairness proof and what the viewer can do. */
export async function raffleDetail(id, user = null) {
  const r = await getRaffle(id);
  const isCreator = Boolean(user && Number(user.id) === Number(r.creator_user_id));
  if ((r.hidden || r.status === 'PENDING' || r.status === 'FAILED') && !isCreator && !isAdmin(user)) throw new RaffleError('Raffle not found');
  const [entries, winners] = await Promise.all([
    query("SELECT wallet, tickets, first_ticket, created_at, refund_sig FROM raffle_entries WHERE raffle_id = ? AND status = 'CONFIRMED' ORDER BY first_ticket", [r.id]),
    query('SELECT place, wallet, ticket, prize_raw, claim_sig FROM raffle_winners WHERE raffle_id = ? ORDER BY place', [r.id]),
  ]);
  const me = user?.wallet_address ?? null;
  const mine = me ? entries.filter((e) => e.wallet === me) : [];
  const myTickets = mine.reduce((a, e) => a + Number(e.tickets), 0);
  const phase = phaseOf(r);
  const drawn = r.status === 'DRAWN';
  const shareText = (raw) =>
    r.prize_kind === 'nft' ? r.prize_name : r.prize_kind === 'sol' ? `${formatSol(BigInt(raw), 4)} SOL` : `${formatTokens(BigInt(raw), Number(r.prize_decimals), 2)} ${r.prize_symbol}`;
  // Holders by wallet (a wallet can buy several times).
  const byWallet = new Map();
  for (const e of entries) byWallet.set(e.wallet, (byWallet.get(e.wallet) ?? 0) + Number(e.tickets));
  return {
    ...cardView(r),
    description: r.description || '',
    prizeAsset: r.prize_asset,
    prizeMint: r.prize_mint,
    maxPerWallet: r.max_per_wallet == null ? null : Number(r.max_per_wallet),
    gateCollection: r.gate_collection,
    createdAt: r.created_at,
    startsAt: r.starts_at,
    entrants: [...byWallet.entries()].map(([wallet, tickets]) => ({ wallet, tickets })).sort((a, b) => b.tickets - a.tickets),
    ranges: entries.map((e) => ({ wallet: e.wallet, from: Number(e.first_ticket), to: Number(e.first_ticket) + Number(e.tickets) - 1 })),
    winnersList: winners.map((w) => ({ place: Number(w.place), wallet: w.wallet, ticket: Number(w.ticket), prize: shareText(w.prize_raw ?? 0), claimed: Boolean(w.claim_sig) })),
    fairness: {
      seedHash: r.seed_hash,
      seed: drawn ? r.seed : null,
      slot: r.draw_slot == null ? null : Number(r.draw_slot),
      blockhash: r.draw_blockhash,
      drawnAt: r.drawn_at,
    },
    me: me
      ? {
          wallet: me,
          tickets: myTickets,
          isCreator,
          won: winners.filter((w) => w.wallet === me).map((w) => ({ place: Number(w.place), claimed: Boolean(w.claim_sig) })),
          canRefund: r.status === 'REFUND' && mine.some((e) => !e.refund_sig),
          refunded: r.status === 'REFUND' && mine.length > 0 && mine.every((e) => e.refund_sig),
          canProceeds: isCreator && drawn && !r.proceeds_sig,
          proceedsDone: Boolean(r.proceeds_sig),
          canReclaim: isCreator && ['UNSOLD', 'REFUND', 'CANCELLED'].includes(r.status) && !r.reclaim_sig,
          reclaimed: Boolean(r.reclaim_sig),
          canCancel: isCreator && phase === 'live' && Number(r.sold) === 0,
        }
      : null,
  };
}

// ── create ──

/**
 * input: { prize: { kind: 'nft', asset } | { kind: 'sol', amount } | { kind: 'token', mint, amount },
 *          title?, description?, ticketUsd, maxTickets, maxPerWallet?, minTickets?, winners?, durationHours, gate? }
 */
export async function prepareCreate(user, input) {
  const wallet = needWallet(user);
  const [{ n: open }] = await query("SELECT COUNT(*) AS n FROM raffles WHERE creator_user_id = ? AND status IN ('PENDING', 'ACTIVE')", [user.id]);
  if (Number(open) >= RAFFLE_LIMITS.maxOpenPerCreator) throw new RaffleError(`You can run ${RAFFLE_LIMITS.maxOpenPerCreator} raffles at once. Wait for one to end first.`);

  const cents = parseCents(input.ticketUsd);
  const maxTickets = int(input.maxTickets);
  if (!maxTickets || maxTickets < RAFFLE_LIMITS.minTickets || maxTickets > RAFFLE_LIMITS.maxTickets) throw new RaffleError(`Tickets: between ${RAFFLE_LIMITS.minTickets} and ${RAFFLE_LIMITS.maxTickets.toLocaleString('en-US')}`);
  const maxPerWallet = int(input.maxPerWallet);
  if (maxPerWallet != null && (maxPerWallet < 1 || maxPerWallet > maxTickets)) throw new RaffleError('Tickets per wallet: from 1 up to the total');
  const minTickets = int(input.minTickets);
  if (minTickets != null && (minTickets < 1 || minTickets > maxTickets)) throw new RaffleError('The minimum must be between 1 and the total tickets');
  const hours = int(input.durationHours);
  if (!hours || hours < RAFFLE_LIMITS.minHours || hours > RAFFLE_LIMITS.maxHours) throw new RaffleError('A raffle runs from 1 hour to 14 days');
  const description = String(input.description ?? '').trim().slice(0, 1000);

  const prize = input.prize ?? {};
  const kind = String(prize.kind ?? '');
  let winners = 1;
  const row = { prize_kind: kind, prize_asset: null, prize_collection_id: null, prize_mint: null, prize_program: null, prize_decimals: null, prize_symbol: null, prize_raw: null, prize_name: '', prize_image: null };
  let ixs;
  let computeUnits = 60_000;
  let lookupTables = [];
  let nftStandard = null;
  let solPrize = 0n;
  let tokenPrize = null; // { mint, raw }
  const escrow = raffleWallet().toBase58();

  if (kind === 'nft') {
    let loaded;
    try {
      loaded = await loadNft(String(prize.asset ?? ''));
    } catch (e) {
      throw new RaffleError(e instanceof MarketError ? e.message : "Couldn't find that NFT. Try again in a moment.");
    }
    const { nft, c } = loaded;
    nftStandard = nft.standard || c.standard || 'core';
    if (nft.owner !== wallet) throw new RaffleError("That NFT isn't in your wallet");
    if (nft.frozen) throw new RaffleError("That NFT is locked (staked or listed somewhere) and can't be raffled");
    const move = await nftTransfer(c, { asset: nft.id ?? prize.asset, from: wallet, to: escrow, payer: wallet });
    ixs = move.ixs;
    computeUnits = move.computeUnits + 20_000;
    lookupTables = move.lookupTables ?? [];
    Object.assign(row, { prize_asset: String(prize.asset), prize_collection_id: c.id, prize_name: String(nft.name || 'NFT').slice(0, 80), prize_image: nft.image ? String(nft.image).slice(0, 500) : null });
  } else if (kind === 'sol' || kind === 'token') {
    winners = int(input.winners) ?? 1;
    if (winners < 1 || winners > RAFFLE_LIMITS.maxWinners) throw new RaffleError(`Winners: 1 to ${RAFFLE_LIMITS.maxWinners}`);
    if (winners > maxTickets) throw new RaffleError("There can't be more winners than tickets");
    if (kind === 'sol') {
      const raw = parseTokenAmount(String(prize.amount ?? ''), 9);
      if (!raw || raw <= 0n) throw new RaffleError('Enter how much SOL to raffle');
      if (raw < RAFFLE_LIMITS.minSolPerWinner * BigInt(winners)) throw new RaffleError('At least 0.01 SOL for each winner');
      solPrize = raw;
      ixs = [SystemProgram.transfer({ fromPubkey: new PublicKey(wallet), toPubkey: raffleWallet(), lamports: raw })];
      Object.assign(row, { prize_raw: raw.toString(), prize_name: `${formatSol(raw, 4)} SOL`, prize_symbol: 'SOL', prize_decimals: 9 });
    } else {
      const t = await tokenInfo(String(prize.mint ?? '').trim());
      const raw = parseTokenAmount(String(prize.amount ?? ''), t.decimals);
      if (!raw || raw <= 0n) throw new RaffleError('Enter how many tokens to raffle');
      if (raw < BigInt(winners)) throw new RaffleError('Not enough tokens to split between the winners');
      const bal = await getTokenRaw(wallet, t.mint, t.program);
      if (bal < raw) throw new RaffleError(`You don't have that many ${t.symbol}`);
      tokenPrize = { mint: t.mint, raw };
      ixs = await tokenMoveIxs({ mint: t.mint, program: t.program, decimals: t.decimals, from: wallet, to: escrow, payer: wallet, raw });
      Object.assign(row, {
        prize_mint: t.mint,
        prize_program: t.program,
        prize_decimals: t.decimals,
        prize_symbol: t.symbol.slice(0, 16),
        prize_raw: raw.toString(),
        prize_name: `${formatTokens(raw, t.decimals, 2)} ${t.symbol}`.slice(0, 80),
        prize_image: t.image ? String(t.image).slice(0, 500) : null,
      });
    }
  } else {
    throw new RaffleError('Pick a prize: an NFT, SOL or a token');
  }

  // Holders only: a collection address (any verified collection) or a Candybook collection link / slug.
  let gate = null;
  let gateName = null;
  const g = String(input.gate ?? '').trim();
  if (g) {
    const slug = g.replace(/^https?:\/\/[^/]+\/c\//, '').replace(/[/?#].*$/, '');
    const [c] = await query(
      "SELECT name, collection_address FROM collections WHERE (collection_address = ? OR slug = ?) AND collection_address IS NOT NULL AND status IN ('LIVE', 'ENDING', 'CLOSED', 'EXTERNAL') LIMIT 1",
      [g, slug]
    );
    if (c) {
      gate = c.collection_address;
      gateName = c.name;
    } else if (isAddress(g)) {
      gate = g;
      gateName = `${g.slice(0, 4)}…${g.slice(-4)}`;
    } else {
      throw new RaffleError("Couldn't find that collection for holders-only");
    }
  }

  // Creation fee in $CANDYBOOK (half treasury, half burned) and the winners' delivery gas in SOL.
  const [settings, meta, prices] = await Promise.all([getSettings(), getTokenMeta(), getPrices({ fresh: true })]);
  const feeCents = Math.max(0, Math.round(Number(settings.raffleFeeUsd ?? 2) * 100));
  const feeRaw = feeCents > 0 ? centsToRaw(feeCents, prices.token, meta.decimals) : 0n;
  const feeSplit = splitFee(feeRaw, 10000);
  const gas = gasPerWinner(kind, nftStandard) * BigInt(winners);
  const needToken = feeRaw + (tokenPrize && tokenPrize.mint === meta.mint ? tokenPrize.raw : 0n);
  if (needToken > 0n) {
    const have = await getTokenRaw(wallet, meta.mint, meta.tokenProgram);
    if (have < needToken) {
      const shortUsd = (Number(needToken - have) / 10 ** meta.decimals) * prices.token;
      return { needTopUp: { cents: Math.max(100, Math.ceil(shortUsd * 100) + 1) } };
    }
  }
  if ((await getLamports(wallet)) < solPrize + gas + MIN_SOL) {
    throw new RaffleError(
      `Not enough SOL. Starting this raffle needs ${formatSol(solPrize + gas + MIN_SOL, 4)} SOL (${solPrize ? `${formatSol(solPrize, 4)} prize + ` : ''}${formatSol(gas, 4)} to send the prizes + network fee).`
    );
  }
  const creator = new PublicKey(wallet);
  ixs.push(SystemProgram.transfer({ fromPubkey: creator, toPubkey: raffleWallet(), lamports: gas }));
  if (feeRaw > 0n) {
    const prog = tokenProgramId(meta.tokenProgram);
    const mint = new PublicKey(meta.mint);
    const fromAta = ataOf(meta.mint, wallet, prog);
    const treasury = treasuryPublicKey();
    const treasuryAta = ataOf(meta.mint, treasury.toBase58(), prog);
    ixs.push(createAssociatedTokenAccountIdempotentInstruction(creator, treasuryAta, treasury, mint, prog));
    if (feeSplit.treasury > 0n) ixs.push(await transferIx(fromAta, mint, treasuryAta, creator, feeSplit.treasury, meta.decimals, prog));
    if (feeSplit.burn > 0n) ixs.push(createBurnCheckedInstruction(fromAta, mint, creator, feeSplit.burn, meta.decimals, [], prog));
    computeUnits += 60_000;
  }
  computeUnits += 5_000;
  const id = randomUUID();
  const seed = randomBytes(32).toString('hex');
  const seedHash = createHash('sha256').update(seed).digest('hex');
  const title = String(input.title ?? '').trim().slice(0, 80) || `Win ${row.prize_name}`.slice(0, 80);
  const built = await build({ user, raffleId: id, kind: 'create', payer: wallet, ixs, computeUnits, lookupTables });
  await query(
    `INSERT INTO raffles (id, creator_user_id, creator_wallet, title, description, prize_kind, prize_asset, prize_collection_id, prize_mint, prize_program,
       prize_decimals, prize_symbol, prize_raw, prize_name, prize_image, winners, ticket_cents, max_tickets, max_per_wallet, min_tickets,
       gate_collection, gate_name, ends_at, duration_hours, seed, seed_hash, create_fee_raw, create_fee_treasury_raw, create_fee_burn_raw, create_fee_cents, gas_lamports)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP() + INTERVAL ? HOUR, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id, user.id, wallet, title, description || null, kind, row.prize_asset, row.prize_collection_id, row.prize_mint, row.prize_program,
      row.prize_decimals, row.prize_symbol, row.prize_raw, row.prize_name, row.prize_image, winners, cents, maxTickets, maxPerWallet, minTickets,
      gate, gateName, hours, hours, seed, seedHash, feeRaw.toString(), feeSplit.treasury.toString(), feeSplit.burn.toString(), feeCents, gas.toString(),
    ]
  );
  const txId = await record({ raffleId: id, kind: 'create', user, wallet, built });
  return {
    id: txId,
    raffleId: id,
    transaction: built.transaction,
    summary: `Start a raffle for ${row.prize_name}: ${plural(maxTickets, 'ticket')} at ${usdText(cents)}, ${plural(winners, 'winner')}, for ${plural(hours, 'hour')}. You pay ${feeRaw > 0n ? `the ${usdText(feeCents)} raffle fee (${formatTokens(feeRaw, meta.decimals, 2)} $${meta.symbol}) and ` : ''}${formatSol(gas, 4)} SOL so ${winners === 1 ? 'the prize is' : 'every prize is'} sent to the winner${winners === 1 ? '' : 's'} automatically. The prize waits in the Candybook raffle wallet until the draw${minTickets ? `; if fewer than ${minTickets} tickets sell, buyers are refunded and you take the prize back` : ''}.`,
  };
}

// ── buy tickets ──

export async function prepareBuy(user, raffleId, count) {
  const wallet = needWallet(user);
  const r = await getRaffle(raffleId);
  if (r.hidden) throw new RaffleError('This raffle is paused');
  if (phaseOf(r) !== 'live') throw new RaffleError('This raffle is closed');
  if (r.creator_wallet === wallet || Number(r.creator_user_id) === Number(user.id)) throw new RaffleError("You can't enter your own raffle");
  const n = int(count);
  if (!n || n < 1) throw new RaffleError('Pick how many tickets');
  const [[held], [mine]] = await Promise.all([
    query("SELECT COALESCE(SUM(tickets), 0) AS n FROM raffle_entries WHERE raffle_id = ? AND status = 'PENDING'", [r.id]),
    query("SELECT COALESCE(SUM(tickets), 0) AS n FROM raffle_entries WHERE raffle_id = ? AND wallet = ? AND status IN ('PENDING', 'CONFIRMED')", [r.id, wallet]),
  ]);
  const left = Number(r.max_tickets) - Number(r.sold) - Number(held.n);
  if (left <= 0) throw new RaffleError('Every ticket is taken right now. Some may free up in a few minutes.');
  if (n > left) throw new RaffleError(`Only ${plural(left, 'ticket')} left`);
  if (r.max_per_wallet != null && Number(mine.n) + n > Number(r.max_per_wallet)) {
    const can = Math.max(0, Number(r.max_per_wallet) - Number(mine.n));
    throw new RaffleError(can ? `You can buy ${plural(can, 'more ticket')}` : `You have the most tickets one wallet can hold (${r.max_per_wallet})`);
  }
  if (r.gate_collection) {
    const holds = await holdsCollection(wallet, r.gate_collection).catch(() => null);
    if (holds == null) throw new RaffleError("Couldn't check your NFTs. Try again in a moment.");
    if (!holds) throw new RaffleError(`This raffle is for ${r.gate_name || 'collection'} holders only`);
  }

  const [meta, prices] = await Promise.all([getTokenMeta(), getPrices({ fresh: true })]);
  const cents = Number(r.ticket_cents) * n;
  const priceRaw = centsToRaw(cents, prices.token, meta.decimals);
  const fee = await quoteFee(new PublicKey(wallet));
  const split = splitFee(priceRaw, fee.feeBps);
  const total = priceRaw + split.fee;
  const bal = await getTokenRaw(wallet, meta.mint, meta.tokenProgram);
  if (bal < total) {
    const shortUsd = (Number(total - bal) / 10 ** meta.decimals) * prices.token;
    return { needTopUp: { cents: Math.max(100, Math.ceil(shortUsd * 100) + 1) } };
  }
  await needSol(wallet);
  const ixs = await tokenMoveIxs({ mint: meta.mint, program: meta.tokenProgram, decimals: meta.decimals, from: wallet, to: raffleWallet().toBase58(), payer: wallet, raw: total });
  const entryId = randomUUID();
  const built = await build({ user, raffleId: r.id, kind: 'buy', payer: wallet, ixs, computeUnits: 90_000 });
  // Book the seats atomically: the raffle must still be open with room (several buyers can race here).
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [[cur]] = await conn.execute(
      "SELECT sold, max_tickets, max_per_wallet, status, ends_at > UTC_TIMESTAMP() AS open FROM raffles WHERE id = ? FOR UPDATE",
      [r.id]
    );
    const [[h]] = await conn.execute("SELECT COALESCE(SUM(tickets), 0) AS n FROM raffle_entries WHERE raffle_id = ? AND status = 'PENDING'", [r.id]);
    const [[m]] = await conn.execute("SELECT COALESCE(SUM(tickets), 0) AS n FROM raffle_entries WHERE raffle_id = ? AND wallet = ? AND status IN ('PENDING', 'CONFIRMED')", [r.id, wallet]);
    if (cur.status !== 'ACTIVE' || !Number(cur.open)) throw new RaffleError('This raffle is closed');
    if (Number(cur.max_tickets) - Number(cur.sold) - Number(h.n) < n) throw new RaffleError('Those tickets were just taken. Pick fewer and try again.');
    if (cur.max_per_wallet != null && Number(m.n) + n > Number(cur.max_per_wallet)) throw new RaffleError(`You can hold up to ${cur.max_per_wallet} tickets in this raffle`);
    await conn.execute(
      `INSERT INTO raffle_entries (id, raffle_id, user_id, wallet, tickets, usd_cents, price_raw, fee_bps, fee_raw, treasury_raw, burn_raw, holder)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [entryId, r.id, user.id, wallet, n, cents, priceRaw.toString(), fee.feeBps, split.fee.toString(), split.treasury.toString(), split.burn.toString(), fee.holder ? 1 : 0]
    );
    await conn.commit();
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
  const txId = await record({ raffleId: r.id, kind: 'buy', user, wallet, entryId, built });
  const usd = (cents + Math.round((cents * fee.feeBps) / 10000)) / 100;
  return {
    id: txId,
    transaction: built.transaction,
    summary: `Buy ${plural(n, 'ticket')} for ${formatTokens(total, meta.decimals, 2)} $${meta.symbol} (${usdText(cents)} + ${fee.feeBps / 100}% fee${fee.holder ? ', holder rate' : ''} ≈ $${usd.toFixed(2)}).${r.min_tickets ? ` If fewer than ${r.min_tickets} tickets sell, you get it all back.` : ''}`,
  };
}

// ── payouts: claim, proceeds, refund, reclaim ──

/** Takes the payout lock on a row (only one payout transaction at a time); false if someone holds it. */
async function lock(table, txCol, untilCol, where, args, txId) {
  const r = await query(
    `UPDATE ${table} SET ${txCol} = ?, ${untilCol} = UTC_TIMESTAMP() + INTERVAL 10 MINUTE
     WHERE ${where} AND (${txCol} IS NULL OR ${untilCol} < UTC_TIMESTAMP())`,
    [txId, ...args]
  );
  return r.affectedRows > 0;
}

async function unlockTx(txId) {
  await query('UPDATE raffles SET proceeds_tx = NULL, proceeds_until = NULL WHERE proceeds_tx = ? AND proceeds_sig IS NULL', [txId]);
  await query('UPDATE raffles SET reclaim_tx = NULL, reclaim_until = NULL WHERE reclaim_tx = ? AND reclaim_sig IS NULL', [txId]);
  await query('UPDATE raffle_winners SET claim_tx = NULL, claim_until = NULL WHERE claim_tx = ? AND claim_sig IS NULL', [txId]);
  await query('UPDATE raffle_entries SET refund_tx = NULL, refund_until = NULL WHERE refund_tx = ? AND refund_sig IS NULL', [txId]);
}

/** The prize (or a winner's share of it) leaving the raffle wallet for `to`. */
async function prizeOutIxs(r, to, payer, raw) {
  const escrow = raffleWallet().toBase58();
  if (r.prize_kind === 'nft') {
    const { c } = await loadNft(r.prize_asset).catch(async () => {
      // a suspended collection still lets the prize go home
      const [col] = await query('SELECT * FROM collections WHERE id = ?', [r.prize_collection_id]);
      if (!col) throw new RaffleError("Couldn't load the prize NFT. Try again in a moment.");
      return { c: col };
    });
    const move = await nftTransfer(c, { asset: r.prize_asset, from: escrow, to, payer, rentTo: payer });
    return { ixs: move.ixs, computeUnits: move.computeUnits + 20_000, lookupTables: move.lookupTables ?? [] };
  }
  if (r.prize_kind === 'sol') {
    return { ixs: [SystemProgram.transfer({ fromPubkey: raffleWallet(), toPubkey: new PublicKey(to), lamports: BigInt(raw) })], computeUnits: 20_000, lookupTables: [] };
  }
  return { ixs: await tokenMoveIxs({ mint: r.prize_mint, program: r.prize_program, decimals: Number(r.prize_decimals), from: escrow, to, payer, raw: BigInt(raw) }), computeUnits: 80_000, lookupTables: [] };
}

async function recordWithId(id, { raffleId, kind, user, wallet, entryId = null, place = null, built }) {
  await query(
    `INSERT INTO raffle_txs (id, raffle_id, kind, user_id, wallet, entry_id, place, message_hash, reference, last_valid)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, raffleId, kind, user.id, wallet, entryId, place, messageHash(built.transaction), built.reference, built.lastValidBlockHeight ?? null]
  );
}

/** Totals of a raffle's confirmed ticket payments. */
async function ticketTotals(raffleId, wallet = null) {
  const [t] = await query(
    `SELECT COALESCE(SUM(price_raw), 0) AS price, COALESCE(SUM(fee_raw), 0) AS fee, COALESCE(SUM(treasury_raw), 0) AS treasury,
            COALESCE(SUM(burn_raw), 0) AS burn, COUNT(*) AS n
       FROM raffle_entries WHERE raffle_id = ? AND status = 'CONFIRMED' ${wallet ? 'AND wallet = ? AND refund_sig IS NULL' : ''}`,
    wallet ? [raffleId, wallet] : [raffleId]
  );
  return { price: BigInt(t.price), fee: BigInt(t.fee), treasury: BigInt(t.treasury), burn: BigInt(t.burn), n: Number(t.n) };
}

/** Creator takes the ticket money; the fee goes to the treasury and the burn. */
export async function prepareProceeds(user, raffleId) {
  const wallet = needWallet(user);
  const r = await getRaffle(raffleId);
  if (Number(r.creator_user_id) !== Number(user.id)) throw new RaffleError("That isn't your raffle");
  if (r.status !== 'DRAWN') throw new RaffleError('The ticket money is paid out after the draw');
  if (r.proceeds_sig) throw new RaffleError('Already paid out');
  await needSol(wallet);
  const txId = randomUUID();
  if (!(await lock('raffles', 'proceeds_tx', 'proceeds_until', 'id = ? AND proceeds_sig IS NULL', [r.id], txId))) throw new RaffleError('A payout is already on its way. Try again in a few minutes.');
  try {
    const meta = await getTokenMeta();
    const t = await ticketTotals(r.id);
    const escrow = raffleWallet().toBase58();
    const prog = tokenProgramId(meta.tokenProgram);
    const mint = new PublicKey(meta.mint);
    const ixs = [];
    if (t.price > 0n) ixs.push(...(await tokenMoveIxs({ mint: meta.mint, program: meta.tokenProgram, decimals: meta.decimals, from: escrow, to: wallet, payer: wallet, raw: t.price })));
    if (t.treasury > 0n) ixs.push(...(await tokenMoveIxs({ mint: meta.mint, program: meta.tokenProgram, decimals: meta.decimals, from: escrow, to: treasuryPublicKey().toBase58(), payer: wallet, raw: t.treasury })));
    if (t.burn > 0n) ixs.push(createBurnCheckedInstruction(ataOf(meta.mint, escrow, prog), mint, raffleWallet(), t.burn, meta.decimals, [], prog));
    if (!ixs.length) throw new RaffleError('There is nothing to pay out');
    const built = await build({ user, raffleId: r.id, kind: 'proceeds', payer: wallet, ixs, computeUnits: 140_000, signers: [raffleKeypair()] });
    await recordWithId(txId, { raffleId: r.id, kind: 'proceeds', user, wallet, built });
    return { id: txId, transaction: built.transaction, summary: `Collect the ticket money: ${formatTokens(t.price, meta.decimals, 2)} $${meta.symbol} from ${plural(r.sold, 'ticket')}.` };
  } catch (e) {
    await unlockTx(txId);
    throw e;
  }
}

/** A buyer takes back everything they paid when the raffle missed its minimum. */
export async function prepareRefund(user, raffleId) {
  const wallet = needWallet(user);
  const r = await getRaffle(raffleId);
  if (r.status !== 'REFUND') throw new RaffleError('Refunds are only for raffles that missed their minimum');
  await needSol(wallet);
  const txId = randomUUID();
  const locked = await query(
    `UPDATE raffle_entries SET refund_tx = ?, refund_until = UTC_TIMESTAMP() + INTERVAL 10 MINUTE
     WHERE raffle_id = ? AND wallet = ? AND status = 'CONFIRMED' AND refund_sig IS NULL AND (refund_tx IS NULL OR refund_until < UTC_TIMESTAMP())`,
    [txId, r.id, wallet]
  );
  if (!locked.affectedRows) throw new RaffleError('Nothing to refund for this wallet (or a refund is already on its way)');
  try {
    const meta = await getTokenMeta();
    const [t] = await query('SELECT COALESCE(SUM(price_raw + fee_raw), 0) AS raw FROM raffle_entries WHERE refund_tx = ?', [txId]);
    const raw = BigInt(t.raw);
    const ixs = await tokenMoveIxs({ mint: meta.mint, program: meta.tokenProgram, decimals: meta.decimals, from: raffleWallet().toBase58(), to: wallet, payer: wallet, raw });
    const built = await build({ user, raffleId: r.id, kind: 'refund', payer: wallet, ixs, computeUnits: 80_000, signers: [raffleKeypair()] });
    await recordWithId(txId, { raffleId: r.id, kind: 'refund', user, wallet, built });
    return { id: txId, transaction: built.transaction, summary: `Get your refund: ${formatTokens(raw, meta.decimals, 2)} $${meta.symbol}, everything you paid for your tickets.` };
  } catch (e) {
    await unlockTx(txId);
    throw e;
  }
}

/** Creator takes the prize back (no tickets sold, minimum missed, or cancelled). Also cancels a live raffle with no tickets. */
export async function prepareReclaim(user, raffleId) {
  const wallet = needWallet(user);
  const r = await getRaffle(raffleId);
  if (Number(r.creator_user_id) !== Number(user.id)) throw new RaffleError("That isn't your raffle");
  if (r.reclaim_sig) throw new RaffleError('The prize is already back');
  if (r.status === 'ACTIVE') {
    // Cancel: only while nobody has a ticket (or one on its way).
    const [{ n }] = await query("SELECT COUNT(*) AS n FROM raffle_entries WHERE raffle_id = ? AND status IN ('PENDING', 'CONFIRMED')", [r.id]);
    if (Number(n) > 0 || Number(r.sold) > 0) throw new RaffleError('Someone already bought a ticket, so this raffle runs to the end');
    const c = await query("UPDATE raffles SET status = 'CANCELLED' WHERE id = ? AND status = 'ACTIVE' AND sold = 0", [r.id]);
    if (!c.affectedRows) throw new RaffleError("This raffle can't be cancelled now");
    r.status = 'CANCELLED';
  }
  if (!['UNSOLD', 'REFUND', 'CANCELLED'].includes(r.status)) throw new RaffleError('The prize goes to the winners');
  await needSol(wallet);
  const txId = randomUUID();
  if (!(await lock('raffles', 'reclaim_tx', 'reclaim_until', 'id = ? AND reclaim_sig IS NULL', [r.id], txId))) throw new RaffleError('The prize is already on its way back. Try again in a few minutes.');
  try {
    const out = await prizeOutIxs(r, r.creator_wallet, wallet, r.prize_raw ?? 0);
    const built = await build({ user, raffleId: r.id, kind: 'reclaim', payer: wallet, ixs: out.ixs, computeUnits: out.computeUnits, signers: [raffleKeypair()], lookupTables: out.lookupTables });
    await recordWithId(txId, { raffleId: r.id, kind: 'reclaim', user, wallet, built });
    return { id: txId, transaction: built.transaction, summary: `Take back the prize: ${prizeText(r)}. It goes back to ${r.creator_wallet.slice(0, 4)}…${r.creator_wallet.slice(-4)}.` };
  } catch (e) {
    await unlockTx(txId);
    throw e;
  }
}

// ── submit + confirm ──

/** Numbers a confirmed purchase's tickets (atomic: the next free numbers, in order of payment). */
async function numberTickets(entry) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [[r]] = await conn.execute('SELECT sold FROM raffles WHERE id = ? FOR UPDATE', [entry.raffle_id]);
    const [[e]] = await conn.execute('SELECT status, first_ticket FROM raffle_entries WHERE id = ? FOR UPDATE', [entry.id]);
    if (e.status === 'CONFIRMED') {
      await conn.commit();
      return;
    }
    const first = Number(r.sold) + 1;
    await conn.execute("UPDATE raffle_entries SET status = 'CONFIRMED', first_ticket = ?, signature = ? WHERE id = ?", [first, entry.signature, entry.id]);
    await conn.execute('UPDATE raffles SET sold = sold + ? WHERE id = ?', [Number(entry.tickets), entry.raffle_id]);
    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

async function confirmTx(t, signature) {
  const r = await query("UPDATE raffle_txs SET status = 'CONFIRMED', signature = ? WHERE id = ? AND status = 'PENDING'", [signature, t.id]);
  if (!r.affectedRows) return false;
  switch (t.kind) {
    case 'create': {
      await query(
        "UPDATE raffles SET status = 'ACTIVE', create_sig = ?, starts_at = UTC_TIMESTAMP(), ends_at = UTC_TIMESTAMP() + INTERVAL duration_hours HOUR WHERE id = ? AND status IN ('PENDING', 'FAILED')",
        [signature, t.raffle_id]
      );
      const [r] = await query('SELECT create_fee_raw, create_fee_treasury_raw, create_fee_burn_raw FROM raffles WHERE id = ?', [t.raffle_id]);
      if (r?.create_fee_raw && BigInt(r.create_fee_raw) > 0n) {
        await query(
          `INSERT IGNORE INTO fee_ledger (tx_signature, kind, payer_wallet, gross_raw, fee_bps, fee_raw, treasury_raw, burn_raw, holder)
           VALUES (?, 'raffle', ?, ?, 10000, ?, ?, ?, 0)`,
          [signature, t.wallet, r.create_fee_raw, r.create_fee_raw, r.create_fee_treasury_raw, r.create_fee_burn_raw]
        ).catch(() => undefined);
      }
      break;
    }
    case 'buy': {
      const [e] = await query('SELECT * FROM raffle_entries WHERE id = ?', [t.entry_id]);
      if (e) await numberTickets({ ...e, signature });
      break;
    }
    case 'claim':
      await query('UPDATE raffle_winners SET claim_sig = ? WHERE raffle_id = ? AND place = ?', [signature, t.raffle_id, t.place]);
      break;
    case 'proceeds': {
      await query('UPDATE raffles SET proceeds_sig = ? WHERE id = ?', [signature, t.raffle_id]);
      const tot = await ticketTotals(t.raffle_id);
      if (tot.fee > 0n) {
        await query(
          `INSERT IGNORE INTO fee_ledger (tx_signature, kind, payer_wallet, gross_raw, fee_bps, fee_raw, treasury_raw, burn_raw, holder)
           VALUES (?, 'raffle', ?, ?, ?, ?, ?, ?, 0)`,
          [signature, t.wallet, tot.price.toString(), tot.price > 0n ? Number((tot.fee * 10000n) / tot.price) : 0, tot.fee.toString(), tot.treasury.toString(), tot.burn.toString()]
        ).catch(() => undefined);
      }
      break;
    }
    case 'refund':
      await query('UPDATE raffle_entries SET refund_sig = ? WHERE refund_tx = ?', [signature, t.id]);
      break;
    case 'reclaim':
      await query('UPDATE raffles SET reclaim_sig = ? WHERE id = ?', [signature, t.raffle_id]);
      break;
    default:
      break;
  }
  await txLog({ userId: t.user_id, kind: 'RAFFLE', refId: t.raffle_id, stage: `confirm-${t.kind}`, ok: true, message: `Raffle ${t.kind}`, details: { signature } });
  return true;
}

async function failTx(t, error) {
  const r = await query("UPDATE raffle_txs SET status = 'FAILED', error = ? WHERE id = ? AND status = 'PENDING'", [String(error).slice(0, 300), t.id]);
  if (!r.affectedRows) return;
  if (t.kind === 'create') await query("UPDATE raffles SET status = 'FAILED' WHERE id = ? AND status = 'PENDING'", [t.raffle_id]);
  if (t.kind === 'buy') await query("UPDATE raffle_entries SET status = 'FAILED' WHERE id = ? AND status = 'PENDING'", [t.entry_id]);
  await unlockTx(t.id);
}

export async function submitRaffleTx(user, id, signed) {
  const [t] = await query('SELECT * FROM raffle_txs WHERE id = ? AND user_id = ?', [String(id ?? '').slice(0, 36), user.id]);
  if (!t) throw new RaffleError('Not found');
  if (t.status !== 'PENDING') throw new RaffleError(t.status === 'CONFIRMED' ? 'Already done' : t.error ?? 'This one failed, start again');
  if (Date.now() - new Date(t.created_at).getTime() > HOLD_MS) {
    await failTx(t, 'Expired');
    throw new RaffleError('That took too long. Start again.');
  }
  let hash;
  try {
    hash = messageHash(signed);
  } catch {
    throw new RaffleError('Invalid signed transaction');
  }
  if (hash !== t.message_hash) throw new RaffleError("That transaction doesn't match the one we prepared");
  let signature;
  try {
    signature = await sendSignedTransaction(signed, t.wallet);
  } catch (e) {
    await failTx(t, e.message);
    await txLog({ userId: user.id, kind: 'RAFFLE', refId: t.raffle_id, stage: `send-${t.kind}`, ok: false, message: e.message, details: { logs: e.logs?.slice?.(-20) } });
    throw new RaffleError(explainTxError(e.message, e.logs ?? []));
  }
  await confirmTx(t, signature);
  return { signature, raffleId: t.raffle_id };
}

// ── the draw ──

/**
 * The winners of a raffle from its seed and block hash: `count` different wallets, each picked by
 * ticket number = SHA-256(seed:blockhash:raffleId:i) mod sold + 1, for i = 0, 1, 2… (a ticket of a wallet
 * that already won is skipped). Pure, so the page can show (and anyone can redo) the exact same steps.
 */
export function winnersFor({ seed, blockhash, raffleId, sold, count, ranges }) {
  const owner = (ticket) => ranges.find((x) => ticket >= x.from && ticket <= x.to)?.wallet ?? null;
  const wallets = new Set(ranges.map((x) => x.wallet));
  const want = Math.min(count, wallets.size);
  const picked = [];
  const seen = new Set();
  for (let i = 0; picked.length < want && i < 100_000; i++) {
    const h = createHash('sha256').update(`${seed}:${blockhash}:${raffleId}:${i}`).digest('hex');
    const ticket = Number(BigInt(`0x${h}`) % BigInt(sold)) + 1;
    const w = owner(ticket);
    if (!w || seen.has(w)) continue;
    seen.add(w);
    picked.push({ wallet: w, ticket });
  }
  return picked;
}

/** A finalized block's slot and hash from after the raffle ended (skips empty slots). */
async function drawBlock() {
  const c = getConnection();
  let slot = await c.getSlot('finalized');
  for (let k = 0; k < 20; k++, slot--) {
    try {
      const b = await c.getBlock(slot, { commitment: 'finalized', maxSupportedTransactionVersion: 0, transactionDetails: 'none', rewards: false });
      if (b?.blockhash) return { slot, blockhash: b.blockhash };
    } catch {
      // skipped slot: try the one before
    }
  }
  throw new Error('No finalized block found');
}

async function drawOne(r) {
  // Wait for purchases still landing, so every paid ticket is in the draw.
  const [{ n: pending }] = await query("SELECT COUNT(*) AS n FROM raffle_entries WHERE raffle_id = ? AND status = 'PENDING'", [r.id]);
  if (Number(pending) > 0) return;
  const [fresh] = await query('SELECT * FROM raffles WHERE id = ?', [r.id]);
  if (!fresh || fresh.status !== 'ACTIVE') return;
  const sold = Number(fresh.sold);
  if (sold === 0) {
    await query("UPDATE raffles SET status = 'UNSOLD', drawn_at = UTC_TIMESTAMP() WHERE id = ? AND status = 'ACTIVE'", [r.id]);
    return;
  }
  if (fresh.min_tickets != null && sold < Number(fresh.min_tickets)) {
    await query("UPDATE raffles SET status = 'REFUND', drawn_at = UTC_TIMESTAMP() WHERE id = ? AND status = 'ACTIVE'", [r.id]);
    return;
  }
  const entries = await query("SELECT wallet, user_id, tickets, first_ticket FROM raffle_entries WHERE raffle_id = ? AND status = 'CONFIRMED'", [r.id]);
  const ranges = entries.map((e) => ({ wallet: e.wallet, from: Number(e.first_ticket), to: Number(e.first_ticket) + Number(e.tickets) - 1 }));
  const block = await drawBlock();
  const picked = winnersFor({ seed: fresh.seed, blockhash: block.blockhash, raffleId: fresh.id, sold, count: Number(fresh.winners), ranges });
  // Token / SOL prizes are split evenly between the winners actually drawn (the remainder to 1st place).
  const total = fresh.prize_raw == null ? 0n : BigInt(fresh.prize_raw);
  const share = picked.length ? total / BigInt(picked.length) : 0n;
  const rest = total - share * BigInt(picked.length);
  const userOf = new Map(entries.map((e) => [e.wallet, e.user_id]));
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const [res] = await conn.execute(
      "UPDATE raffles SET status = 'DRAWN', draw_slot = ?, draw_blockhash = ?, drawn_at = UTC_TIMESTAMP(), winners = ? WHERE id = ? AND status = 'ACTIVE'",
      [block.slot, block.blockhash, fresh.prize_kind === 'nft' ? 1 : Math.max(1, picked.length), fresh.id]
    );
    if (!res.affectedRows) {
      await conn.rollback();
      return;
    }
    for (let i = 0; i < picked.length; i++) {
      const raw = fresh.prize_kind === 'nft' ? null : (share + (i === 0 ? rest : 0n)).toString();
      await conn.execute('INSERT INTO raffle_winners (raffle_id, place, wallet, user_id, ticket, prize_raw) VALUES (?, ?, ?, ?, ?, ?)', [fresh.id, i + 1, picked[i].wallet, userOf.get(picked[i].wallet) ?? null, picked[i].ticket, raw]);
    }
    await conn.commit();
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
  await txLog({ kind: 'RAFFLE', refId: fresh.id, stage: 'draw', ok: true, message: `Drew ${picked.length} winner(s) from ${sold} tickets`, details: { slot: block.slot, blockhash: block.blockhash } });
  import('./notifications')
    .then((n) => n.onRaffleWon(fresh, picked.map((p) => ({ wallet: p.wallet, user_id: userOf.get(p.wallet) ?? null }))))
    .catch(() => undefined);
}

// ── prize delivery ──

/**
 * Sends drawn prizes to their winners automatically. The raffle wallet signs and pays the network fee
 * (and any token account), out of the SOL the creator paid per winner when the raffle started. Each send
 * is recorded with a reference first, so one that never confirms is settled (or retried) safely.
 */
async function deliverPrizes() {
  const due = await query(
    `SELECT w.* FROM raffle_winners w JOIN raffles r ON r.id = w.raffle_id
      WHERE r.status = 'DRAWN' AND w.claim_sig IS NULL AND (w.claim_tx IS NULL OR w.claim_until < UTC_TIMESTAMP())
        AND NOT EXISTS (SELECT 1 FROM raffle_txs t WHERE t.raffle_id = w.raffle_id AND t.kind = 'claim' AND t.place = w.place AND t.status = 'PENDING')
      ORDER BY r.drawn_at, w.place LIMIT 5`
  );
  for (const w of due) {
    const [r] = await query('SELECT * FROM raffles WHERE id = ?', [w.raffle_id]);
    const txId = randomUUID();
    if (!(await lock('raffle_winners', 'claim_tx', 'claim_until', 'raffle_id = ? AND place = ? AND claim_sig IS NULL', [w.raffle_id, w.place], txId))) continue;
    let built;
    try {
      const kp = raffleKeypair();
      const out = await prizeOutIxs(r, w.wallet, kp.publicKey.toBase58(), w.prize_raw ?? 0);
      built = await buildTransaction({ payer: kp.publicKey, instructions: out.ixs, computeUnits: out.computeUnits, signers: [kp], lookupTables: out.lookupTables, reference: true });
      const sim = await simulateTransaction(built.transaction);
      if (!sim.ok) {
        // Leave the lock to run out: tried again in 10 minutes.
        await txLog({ kind: 'RAFFLE', refId: r.id, stage: 'deliver-simulate', ok: false, message: explainTxError(sim.err, sim.logs), details: { place: w.place, logs: sim.logs.slice(-15) } });
        continue;
      }
    } catch (e) {
      await txLog({ kind: 'RAFFLE', refId: r.id, stage: 'deliver-build', ok: false, message: String(e?.message ?? e), details: { place: w.place } });
      continue;
    }
    const owner = { id: w.user_id ?? r.creator_user_id };
    await recordWithId(txId, { raffleId: r.id, kind: 'claim', user: owner, wallet: w.wallet, place: w.place, built });
    try {
      const signature = await sendSignedTransaction(built.transaction, raffleWallet().toBase58());
      const [t] = await query('SELECT * FROM raffle_txs WHERE id = ?', [txId]);
      await confirmTx(t, signature);
    } catch (e) {
      // Not known to have landed: the stale-transaction check settles it (confirms it, or frees it for a retry).
      await txLog({ kind: 'RAFFLE', refId: r.id, stage: 'deliver-send', ok: false, message: String(e?.message ?? e), details: { place: w.place } });
    }
  }
}

// ── worker ──

async function settleStale() {
  const rows = await query(`SELECT * FROM raffle_txs WHERE status = 'PENDING' AND created_at < UTC_TIMESTAMP() - INTERVAL ${STALE_SECONDS} SECOND ORDER BY created_at LIMIT 20`);
  for (const t of rows) {
    if (!(await pastValidity(t.last_valid, t.created_at).catch(() => false))) continue;
    const found = await findByReference(t.reference).catch(() => undefined);
    if (found === undefined) continue;
    if (found?.signature) await confirmTx(t, found.signature);
    else await failTx(t, 'Not sent');
  }
}

async function drawDue() {
  const due = await query(
    `SELECT * FROM raffles WHERE status IN (${OPEN_DRAW_STATES.map(() => '?').join(',')}) AND (ends_at <= UTC_TIMESTAMP() OR sold >= max_tickets) ORDER BY ends_at LIMIT 10`,
    OPEN_DRAW_STATES
  );
  for (const r of due) {
    try {
      await drawOne(r);
    } catch (e) {
      console.error('[raffles] draw', r.id, e?.message ?? e);
    }
  }
}

let running = false;
export async function raffleTick() {
  if (running) return;
  running = true;
  try {
    await settleStale();
    await drawDue();
    await deliverPrizes();
    // Raffles nobody finished creating: gone after their transaction expired.
    await query("UPDATE raffles SET status = 'FAILED' WHERE status = 'PENDING' AND created_at < UTC_TIMESTAMP() - INTERVAL 30 MINUTE AND id NOT IN (SELECT raffle_id FROM raffle_txs WHERE kind = 'create' AND status = 'PENDING')");
  } catch (e) {
    console.error('[raffles] tick', e?.message ?? e);
  } finally {
    running = false;
  }
}

export function ensureRaffleWorker() {
  if (globalThis.__cbRaffleWorker) return;
  globalThis.__cbRaffleWorker = setInterval(() => raffleTick(), 20_000);
  setTimeout(() => raffleTick(), 5_000);
}

// ── admin ──

export async function adminRaffles({ page = 1 } = {}) {
  const pg = Math.max(1, Number(page) || 1);
  const rows = await query(`SELECT * FROM raffles WHERE status <> 'FAILED' ORDER BY created_at DESC LIMIT 30 OFFSET ${(pg - 1) * 30}`);
  const [{ n }] = await query("SELECT COUNT(*) AS n FROM raffles WHERE status <> 'FAILED'");
  return { raffles: rows.map((r) => ({ ...cardView(r), hidden: Boolean(r.hidden), status: r.status, createdAt: r.created_at })), total: Number(n), page: pg, pages: Math.ceil(Number(n) / 30), wallet: raffleWallet().toBase58() };
}

export async function setRaffleHidden(id, hidden) {
  await query('UPDATE raffles SET hidden = ? WHERE id = ?', [hidden ? 1 : 0, String(id).slice(0, 36)]);
}

/** A public raffle's card (link previews); null when it's hidden or never started. */
export async function publicRaffle(id) {
  const [r] = await query('SELECT * FROM raffles WHERE id = ?', [String(id ?? '').slice(0, 36)]);
  if (!r || r.hidden || r.status === 'PENDING' || r.status === 'FAILED') return null;
  return { ...cardView(r), description: r.description || '' };
}
