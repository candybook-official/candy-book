import { randomUUID } from 'node:crypto';
import { PublicKey, SystemProgram } from '@solana/web3.js';
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createBurnCheckedInstruction,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import { getCandyMachineSize } from '@metaplex-foundation/mpl-core-candy-machine';
import { getMerkleTreeSize } from '@metaplex-foundation/mpl-account-compression';
import { query } from './db';
import { tokenCa } from './config';
import { getSettings } from './settings';
import { getPrices } from './price';
import { getTokenMeta } from './token-market';
import { centsToRaw, formatSol, formatTokens } from './token-math.mjs';
import { splitFee } from './fee-math.mjs';
import { firstError, validateCollection, validateDetails } from './collection-rules.mjs';
import { NameError, resolveNames, resolveNamesInLines } from './sns';
import { deployerKeypair, escrowKeypair, poolKeypair, treasuryPublicKey } from './keys';
import {
  buildTransaction,
  explainTxError,
  findByReference,
  getConnection,
  getLamports,
  getTokenRaw,
  isWalletAddress,
  sendSignedTransaction,
  simulateTransaction,
  tokenProgramId,
  transferIx,
} from './solana';
import { quoteSizes } from './irys';
import { deployerTxFee } from './umi';
import { messageHash } from './tx-verify';
import { txLog } from './tx-log';
import { removeUpload } from './uploads';
import { bunnyDelete } from './bunny';

/*
 * Fixed-price collections: details, mint phases, payouts, the creator's launch payment and views.
 *
 * Who pays what (nothing comes out of the platform's pocket):
 *  - creator: one transaction with a SOL deposit (storage + Candy Machine rent + every network fee
 *    to deploy, reveal and close, plus a 10% buffer) and the launch fee in $CANDYBOOK.
 *    Unused SOL and the Candy Machine rent go back to the creator when the mint closes.
 *  - buyer: the mint price and the platform fee in $CANDYBOOK, plus the NFT's rent and network fee in SOL.
 */

export class CollectionError extends Error {}

const URI_LENGTH = 44; // storage ids are 43 characters; one spare
const CM_MAX_BYTES = 10 * 1024 * 1024 - 1024;
const LINE_BUDGET_BYTES = 880; // room for config lines in one transaction
const SETUP_RESERVE = 10_000_000n; // 0.01 SOL kept for network fees on top of the deposit
const REVEAL_PER_TX = 2;
const RENT_PER_BYTE = 6960n;

export const PRE_PAY = ['DRAFT', 'CHECKING', 'READY', 'INVALID'];

// ── reads ──
const COLS = `id, slug, creator_user_id, creator_wallet, name, symbol, description, website, x_url, links, royalty_bps,
  price_cents, per_wallet_limit, start_at, end_at, image_url, banner_url, status, status_message,
  progress, progress_total, supply, quote, deposit_lamports, spent_lamports, launch_fee_raw, paid_signature,
  collection_address, candy_machine, candy_guard, minted, live_at, ended_reason, closed_at, refund_lamports,
  refund_signature, zip_bytes, created_at, updated_at, guard_version, featured, referral_bps, hidden,
  hidden_image_url, reveal_hash, reveal_requested, revealed_at, name_length, standard, mint_mode, lookup_table, merkle_tree, tree_depth, pricing, curve_start_cents, curve_step_bps, escrow, escrow_raw, escrow_released_raw, escrow_stage, escrow_second_at,
  verified, verified_at, verify_code, verify_code_at, verify_tweet_url, suspended, suspended_reason, rarity_at, external, claimed_at`;

export async function getCollection(id) {
  const [row] = await query(`SELECT ${COLS} FROM collections WHERE id = ?`, [id]);
  return row ?? null;
}

export async function getOwnedCollection(user, id) {
  const c = await getCollection(id);
  if (!c || Number(c.creator_user_id) !== Number(user.id)) throw new CollectionError('Collection not found');
  return c;
}

export async function getBySlug(slug) {
  const [row] = await query(`SELECT ${COLS} FROM collections WHERE slug = ?`, [String(slug).slice(0, 80)]);
  return row ?? null;
}

/** Phases for one or many collections: Map(collectionId -> phase[]). */
export async function loadPhases(ids) {
  const out = new Map(ids.map((id) => [id, []]));
  if (!ids.length) return out;
  const rows = await query(`SELECT * FROM collection_phases WHERE collection_id IN (${ids.map(() => '?').join(', ')}) ORDER BY idx`, ids);
  for (const r of rows) out.get(r.collection_id)?.push(r);
  return out;
}

export async function getPhases(id) {
  return (await loadPhases([id])).get(id) ?? [];
}

export async function getPayouts(c) {
  const rows = await query('SELECT wallet, pct FROM collection_payouts WHERE collection_id = ? ORDER BY pct DESC, wallet', [c.id]);
  return rows.length ? rows.map((r) => ({ wallet: r.wallet, pct: Number(r.pct) })) : [{ wallet: c.creator_wallet, pct: 100 }];
}

export async function allowlistCounts(id) {
  const rows = await query('SELECT phase_idx, COUNT(*) AS n FROM collection_allowlist WHERE collection_id = ? GROUP BY phase_idx', [id]);
  return Object.fromEntries(rows.map((r) => [r.phase_idx, Number(r.n)]));
}

/** The allowlist row for a wallet in a phase (null if not listed). */
export async function allowlistEntry(id, phaseIdx, wallet) {
  const [r] = await query('SELECT wallet_limit FROM collection_allowlist WHERE collection_id = ? AND phase_idx = ? AND wallet = ?', [id, phaseIdx, wallet]);
  return r ? { limit: r.wallet_limit } : null;
}

export function phaseState(p, now = new Date()) {
  if (now < new Date(p.start_at)) return 'upcoming';
  if (p.end_at && now >= new Date(p.end_at)) return 'ended';
  return 'live';
}

export function phaseView(p, now = new Date()) {
  return {
    idx: p.idx,
    name: p.name,
    startAt: p.start_at,
    endAt: p.end_at,
    priceUsd: p.price_cents / 100,
    walletLimit: p.wallet_limit,
    supplyCap: p.supply_cap,
    gate: p.gate,
    gateCollection: p.gate_collection,
    gateMinUsd: p.gate_min_usd,
    state: phaseState(p, now),
  };
}

/** Overall phase of a collection for cards: setup | upcoming | live | ended. */
export function phaseOf(c, phases = [], now = new Date()) {
  if (c.status === 'ENDING' || c.status === 'CLOSED') return 'ended';
  if (c.status !== 'LIVE') return 'setup';
  if (phases.some((p) => phaseState(p, now) === 'live')) return 'live';
  if (phases.some((p) => phaseState(p, now) === 'upcoming')) return 'upcoming';
  return now < new Date(c.start_at) ? 'upcoming' : c.end_at ? 'ended' : 'live';
}

/** What anyone may see about a collection. */
function parseLinks(raw) {
  if (!raw) return [];
  try {
    const list = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(list) ? list.filter((l) => l?.url && (l.label || l.icon)).map((l) => ({ icon: l.icon ?? null, label: l.label ?? '', url: l.url })) : [];
  } catch {
    return [];
  }
}

export function publicView(c, phases = []) {
  const now = new Date();
  const hiddenNow = Boolean(c.hidden) && !c.revealed_at;
  const live = phases.filter((p) => phaseState(p, now) === 'live');
  const next = phases.filter((p) => phaseState(p, now) === 'upcoming');
  const shown = live.length ? live : next.length ? next : phases;
  return {
    id: c.id,
    slug: c.slug,
    name: c.name,
    symbol: c.symbol,
    description: c.description,
    website: c.website,
    x: c.x_url,
    links: parseLinks(c.links),
    royaltyPct: c.royalty_bps / 100,
    priceUsd: shown.length ? Math.min(...shown.map((p) => p.price_cents)) / 100 : c.price_cents / 100,
    maxPerWallet: c.per_wallet_limit,
    startAt: c.start_at,
    endAt: c.end_at,
    image: c.image_url,
    banner: c.banner_url,
    status: c.status,
    phase: phaseOf(c, phases, now),
    phases: phases.map((p) => phaseView(p, now)),
    supply: c.supply,
    minted: c.minted,
    creator: c.creator_wallet,
    collectionAddress: c.collection_address,
    candyMachine: c.candy_machine,
    endedReason: c.ended_reason,
    featured: Boolean(c.featured),
    referralPct: c.referral_bps / 100,
    hidden: hiddenNow,
    hiddenImage: c.hidden_image_url,
    revealHash: c.reveal_hash,
    revealed: Boolean(c.revealed_at),
    canAirdrop: Number(c.guard_version) >= 2,
    standard: c.standard ?? 'core',
    mintMode: c.mint_mode ?? 'random',
    pricing: c.pricing ?? 'fixed',
    escrow: Boolean(c.escrow),
    verified: Boolean(c.verified),
    external: Boolean(Number(c.external)),
    claimed: Boolean(c.claimed_at),
    suspended: Boolean(c.suspended),
    suspendedReason: c.suspended ? c.suspended_reason ?? null : null,
    curveStartUsd: c.curve_start_cents != null ? c.curve_start_cents / 100 : null,
    curveStepPct: c.curve_step_bps != null ? c.curve_step_bps / 100 : null,
  };
}

/** What the creator sees on their dashboard (adds setup status, money, payouts, allowlist counts). */
export function ownerView(c, phases = [], extra = {}) {
  return {
    ...publicView(c, phases),
    hiddenMint: Boolean(c.hidden),
    revealRequested: Boolean(c.reveal_requested),
    statusMessage: c.status_message,
    progress: c.progress,
    progressTotal: c.progress_total,
    quote: typeof c.quote === 'string' ? JSON.parse(c.quote) : c.quote,
    depositLamports: c.deposit_lamports?.toString() ?? null,
    refundLamports: c.refund_lamports?.toString() ?? null,
    refundSignature: c.refund_signature,
    paidSignature: c.paid_signature,
    zipBytes: c.zip_bytes,
    verifyCode: c.verified ? null : c.verify_code ?? null,
    verifyTweet: c.verify_tweet_url ?? null,
    ...extra,
  };
}

export async function ownerViewFull(c) {
  const [phases, payouts, allowlists] = await Promise.all([getPhases(c.id), getPayouts(c), allowlistCounts(c.id)]);
  let escrowInfo = null;
  if (c.escrow) {
    const meta = await getTokenMeta().catch(() => null);
    const fmt = (raw) => (meta ? formatTokens(BigInt(raw ?? 0), meta.decimals, 2) : String(raw ?? 0));
    escrowInfo = {
      stage: c.escrow_stage,
      held: fmt(BigInt(c.escrow_raw ?? 0) - BigInt(c.escrow_released_raw ?? 0)),
      released: fmt(c.escrow_released_raw),
      total: fmt(c.escrow_raw),
      secondAt: c.escrow_second_at,
    };
  }
  return ownerView(c, phases, { payouts, allowlists, escrowInfo });
}

const LAUNCHED = "status IN ('LIVE', 'ENDING', 'CLOSED')";

/**
 * The signed-in creator's collections: every one still being set up, plus one page of launched ones.
 * Returns { setup, launched, total } (total = launched count).
 */
export async function listMine(user, page = 1, limit = 12) {
  const setupRows = await query(`SELECT ${COLS} FROM collections WHERE creator_user_id = ? AND NOT ${LAUNCHED} AND status NOT IN ('DELETING', 'EXTERNAL') ORDER BY created_at DESC LIMIT 100`, [user.id]);
  // Outside projects the user claimed (listed on Candybook, not launched here).
  const projectRows = await query(`SELECT ${COLS} FROM collections WHERE creator_user_id = ? AND status = 'EXTERNAL' ORDER BY claimed_at DESC LIMIT 100`, [user.id]);
  const [{ n }] = await query(`SELECT COUNT(*) AS n FROM collections WHERE creator_user_id = ? AND ${LAUNCHED}`, [user.id]);
  const rows = await query(
    `SELECT ${COLS} FROM collections WHERE creator_user_id = ? AND ${LAUNCHED} ORDER BY created_at DESC LIMIT ${Number(limit)} OFFSET ${Number((page - 1) * limit)}`,
    [user.id]
  );
  const phases = await loadPhases([...setupRows, ...rows].map((r) => r.id));
  return {
    setup: setupRows.map((r) => ownerView(r, phases.get(r.id))),
    launched: rows.map((r) => ownerView(r, phases.get(r.id))),
    projects: projectRows.map((r) => publicView(r, [])),
    total: Number(n),
  };
}

/**
 * Explore: featured live drops (always shown), then one page of everything else
 * (live first, then closing, then ended; newest first). Returns { featured, collections, total }.
 */
/**
 * Collections to browse. Default: up to 12 featured live drops apart, then one page of the rest.
 * `flat`: one list, `limit` per page exactly, featured live drops first (for the /collections page).
 */
export async function listExplore(page = 1, limit = 24, { flat = false } = {}) {
  const featuredWhere = "status = 'LIVE' AND featured = 1 AND suspended = 0";
  if (flat) {
    const [{ n }] = await query(`SELECT COUNT(*) AS n FROM collections WHERE ${LAUNCHED} AND suspended = 0`);
    const rows = await query(
      `SELECT ${COLS} FROM collections WHERE ${LAUNCHED} AND suspended = 0
       ORDER BY (${featuredWhere}) DESC, FIELD(status, 'LIVE', 'ENDING', 'CLOSED'), live_at DESC LIMIT ${Number(limit)} OFFSET ${Number((page - 1) * limit)}`
    );
    const phases = await loadPhases(rows.map((r) => r.id));
    return { featured: [], collections: rows.map((r) => publicView(r, phases.get(r.id))), total: Number(n) };
  }
  const featuredRows = await query(`SELECT ${COLS} FROM collections WHERE ${featuredWhere} ORDER BY featured_at DESC, live_at DESC LIMIT 12`);
  const [{ n }] = await query(`SELECT COUNT(*) AS n FROM collections WHERE ${LAUNCHED} AND suspended = 0 AND NOT (${featuredWhere})`);
  const rows = await query(
    `SELECT ${COLS} FROM collections WHERE ${LAUNCHED} AND suspended = 0 AND NOT (${featuredWhere})
     ORDER BY FIELD(status, 'LIVE', 'ENDING', 'CLOSED'), live_at DESC LIMIT ${Number(limit)} OFFSET ${Number((page - 1) * limit)}`
  );
  const phases = await loadPhases([...featuredRows, ...rows].map((r) => r.id));
  return {
    featured: featuredRows.map((r) => publicView(r, phases.get(r.id))),
    collections: rows.map((r) => publicView(r, phases.get(r.id))),
    total: Number(n),
  };
}

// ── writes ──
function slugify(name) {
  const base =
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'collection';
  return `${base}-${randomUUID().slice(0, 6)}`;
}

/** Swaps Solana names (devswitch.sol) in payout wallets and allowlists for the wallets they point to. */
async function resolveFormNames(body) {
  if (!body || typeof body !== 'object') return body;
  try {
    const out = { ...body };
    if (Array.isArray(body.payouts)) {
      const map = await resolveNames(body.payouts.map((p) => String(p?.wallet ?? '')));
      if (map.size) out.payouts = body.payouts.map((p) => (map.has(String(p?.wallet ?? '').trim()) ? { ...p, wallet: map.get(String(p.wallet).trim()) } : p));
    }
    if (Array.isArray(body.phases)) {
      out.phases = [];
      for (const p of body.phases) out.phases.push(p && typeof p.allowlist === 'string' ? { ...p, allowlist: await resolveNamesInLines(p.allowlist) } : p);
    }
    return out;
  } catch (e) {
    if (e instanceof NameError) throw new CollectionError(e.message);
    throw e;
  }
}

async function check(rawBody, opts) {
  const body = await resolveFormNames(rawBody);
  const { errors, value } = validateCollection(body, opts);
  const msg = firstError(errors, body);
  if (msg) throw new CollectionError(msg);
  return value;
}

async function savePhasesAndPayouts(id, v) {
  await query('DELETE FROM collection_phases WHERE collection_id = ?', [id]);
  for (const [i, p] of v.phases.entries()) {
    await query(
      `INSERT INTO collection_phases (collection_id, idx, name, start_at, end_at, price_cents, wallet_limit, supply_cap, gate, gate_collection, gate_min_usd)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, i, p.name, p.start, p.end, p.priceCents, p.walletLimit, p.supplyCap, p.gate, p.gateCollection, p.gateMinUsd]
    );
    if (p.gate !== 'allowlist') {
      await query('DELETE FROM collection_allowlist WHERE collection_id = ? AND phase_idx = ?', [id, i]);
    } else if (p.allowlist) {
      await query('DELETE FROM collection_allowlist WHERE collection_id = ? AND phase_idx = ?', [id, i]);
      for (let j = 0; j < p.allowlist.length; j += 500) {
        const chunk = p.allowlist.slice(j, j + 500);
        await query(
          `INSERT IGNORE INTO collection_allowlist (collection_id, phase_idx, wallet, wallet_limit) VALUES ${chunk.map(() => '(?, ?, ?, ?)').join(', ')}`,
          chunk.flatMap((w) => [id, i, w.wallet, w.limit])
        );
      }
    }
  }
  await query('DELETE FROM collection_allowlist WHERE collection_id = ? AND phase_idx >= ?', [id, v.phases.length]);
  await query('DELETE FROM collection_payouts WHERE collection_id = ?', [id]);
  for (const p of v.payouts) await query('INSERT INTO collection_payouts (collection_id, wallet, pct) VALUES (?, ?, ?)', [id, p.wallet, p.pct]);
}

export async function createCollection(user, body) {
  if (!tokenCa) throw new CollectionError('Launching opens when the token launches');
  if (!isWalletAddress(user.wallet_address)) throw new CollectionError('Sign in with a Solana wallet first');
  const v = await check(body);
  const id = randomUUID();
  await query(
    `INSERT INTO collections (id, slug, creator_user_id, creator_wallet, name, symbol, description, website, x_url, links,
       royalty_bps, price_cents, per_wallet_limit, start_at, end_at, hidden, referral_bps, standard, mint_mode, pricing, curve_start_cents, curve_step_bps, escrow)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, slugify(v.name), user.id, user.wallet_address, v.name, v.symbol, v.description, v.website, v.x, JSON.stringify(v.links), v.royaltyBps, v.priceCents, v.maxPerWallet, v.start, v.end, v.hidden ? 1 : 0, v.referralBps, v.standard, v.mintMode, v.pricing, v.curveStartCents, v.curveStepBps, v.escrow ? 1 : 0]
  );
  await savePhasesAndPayouts(id, v);
  return ownerViewFull(await getCollection(id));
}

export async function updateCollection(user, id, body) {
  const c = await getOwnedCollection(user, id);
  if (!PRE_PAY.includes(c.status)) throw new CollectionError("Details can't be changed after the launch is paid");
  const counts = await allowlistCounts(id);
  const v = await check(body, { existingAllowlists: new Set(Object.keys(counts).map(Number)) });
  await query(
    `UPDATE collections SET name = ?, symbol = ?, description = ?, website = ?, x_url = ?, links = ?, royalty_bps = ?, price_cents = ?,
       per_wallet_limit = ?, start_at = ?, end_at = ?, hidden = ?, referral_bps = ?, standard = ?, mint_mode = ?, pricing = ?, curve_start_cents = ?, curve_step_bps = ?, escrow = ?, quote = NULL WHERE id = ?`,
    [v.name, v.symbol, v.description, v.website, v.x, JSON.stringify(v.links), v.royaltyBps, v.priceCents, v.maxPerWallet, v.start, v.end, v.hidden ? 1 : 0, v.referralBps, v.standard, v.mintMode, v.pricing, v.curveStartCents, v.curveStepBps, v.escrow ? 1 : 0, id]
  );
  await savePhasesAndPayouts(id, v);
  return ownerViewFull(await getCollection(id));
}

// Collections that were never paid for can be cancelled (by the creator, or automatically when left
// untouched for 30 days). Everything about them is deleted: rows, the uploaded zip and preview images.
const CANCELLABLE = ['DRAFT', 'INVALID', 'READY'];

/**
 * Deletes an unpaid collection. Returns false when it can't be deleted now: it's paid, being checked,
 * or a launch payment is on its way (that payment then launches it as usual).
 */
export async function purgeUnpaid(id) {
  const [c] = await query('SELECT status, zip_path FROM collections WHERE id = ?', [id]);
  if (!c) return true;
  if (c.status !== 'DELETING') {
    if (!CANCELLABLE.includes(c.status)) return false;
    // Claim it first: a payment being sent right now sees the status change and stops.
    const r = await query("UPDATE collections SET status = 'DELETING' WHERE id = ? AND status = ?", [id, c.status]);
    if (!r.affectedRows) return false;
    const [paying] = await query(
      `SELECT 1 FROM launch_payments WHERE collection_id = ?
       AND (status = 'CONFIRMED' OR (status = 'PENDING' AND created_at > UTC_TIMESTAMP(3) - INTERVAL 5 MINUTE)) LIMIT 1`,
      [id]
    );
    if (paying) {
      await query("UPDATE collections SET status = ? WHERE id = ? AND status = 'DELETING'", [c.status, id]);
      return false;
    }
  }
  await removeUpload(c.zip_path);
  await bunnyDelete(`c/${id}/`);
  for (const table of ['item_traits', 'collection_items', 'collection_allowlist', 'collection_phases', 'collection_payouts', 'launch_payments']) {
    await query(`DELETE FROM ${table} WHERE collection_id = ?`, [id]);
  }
  await query("DELETE FROM collections WHERE id = ? AND status = 'DELETING'", [id]);
  return true;
}

/** The creator cancels a collection before paying for its launch. */
export async function cancelCollection(user, id) {
  const c = await getOwnedCollection(user, id);
  if (c.status === 'CHECKING') throw new CollectionError("We're still checking your zip. Try again in a minute.");
  if (!CANCELLABLE.includes(c.status) && c.status !== 'DELETING') throw new CollectionError("This collection is already paid for, so it can't be cancelled.");
  if (!(await purgeUnpaid(c.id))) throw new CollectionError("A launch payment for this collection is on its way, so it can't be cancelled.");
  return { deleted: true };
}

/** Description, website, X and extra links: the creator can change these any time, before or after launch. */
export async function updateDetails(user, id, body) {
  const c = await getOwnedCollection(user, id);
  const { errors, value: v } = validateDetails(body);
  const msg = firstError(errors, body);
  if (msg) throw new CollectionError(msg);
  // A new X account means the badge (earned on the old one) has to be earned again.
  await query(
    `UPDATE collections SET verified = IF(x_url <=> ?, verified, 0), verify_code = IF(x_url <=> ?, verify_code, NULL),
       description = ?, website = ?, x_url = ?, links = ? WHERE id = ?`,
    [v.x, v.x, v.description, v.website, v.x, JSON.stringify(v.links), c.id]
  );
  return ownerViewFull(await getCollection(c.id));
}

/** The creator ends a live mint early. The worker closes it and refunds the deposit. */
export async function endMint(user, id) {
  const c = await getOwnedCollection(user, id);
  if (c.status !== 'LIVE') throw new CollectionError('Only a live mint can be ended');
  await query("UPDATE collections SET status = 'ENDING', ended_reason = 'creator', retry_at = NULL, attempts = 0 WHERE id = ? AND status = 'LIVE'", [id]);
  return ownerViewFull(await getCollection(id));
}

/** Hidden mint: reveal now (minted NFTs get their art; later mints are revealed as they happen). */
export async function requestReveal(user, id) {
  const c = await getOwnedCollection(user, id);
  if (!c.hidden) throw new CollectionError("This collection isn't hidden");
  if (!['LIVE', 'ENDING', 'CLOSED'].includes(c.status)) throw new CollectionError('Reveal after the collection is live');
  await query('UPDATE collections SET reveal_requested = 1 WHERE id = ?', [id]);
  return ownerViewFull(await getCollection(id));
}

// ── launch quote + payment ──
/** File sizes to store: every image, every metadata file (rewritten, a bit larger), the collection image + json, the hidden art. */
async function storageSizes(c) {
  const rows = await query('SELECT image_size, meta_size FROM collection_items WHERE collection_id = ?', [c.id]);
  const [x] = await query('SELECT cover_size, hidden_size, hidden FROM collections WHERE id = ?', [c.id]);
  const sizes = [];
  for (const r of rows) sizes.push(Number(r.image_size), Number(r.meta_size) + 600);
  if (x?.cover_size != null) sizes.push(Number(x.cover_size), 2000);
  if (x?.hidden) sizes.push(Number(x.hidden_size ?? x.cover_size ?? 0), 2000);
  return sizes;
}

/** Merkle tree shape for a compressed collection of `supply` items: { depth, buffer, canopy }. */
export function treeParams(supply) {
  const options = [[3, 8], [5, 8], [14, 64], [15, 64], [16, 64], [17, 64], [18, 64], [19, 64], [20, 256], [24, 512], [26, 512], [30, 512]];
  const [depth, buffer] = options.find(([d]) => 2 ** d >= supply) ?? options[options.length - 1];
  // A canopy keeps proofs short (at most 10 nodes) so the NFTs stay cheap to trade later.
  return { depth, buffer, canopy: Math.max(0, depth - 10) };
}

/** On-chain name of a hidden NFT before reveal (Candy Machine fills in the number). */
export const hiddenName = (name) => `${name.slice(0, 22)} #$ID+1$`;

/**
 * The creator's SOL deposit: storage + Candy Machine rent + network fees (+ reveal) + 10% buffer, and
 * the launch fee in tokens. Prices are live, so the quote is rebuilt whenever it's shown or paid.
 */
export async function buildQuote(c) {
  if (c.status !== 'READY') throw new CollectionError('Upload a valid zip first');
  const settings = await getSettings();
  const [meta, prices] = await Promise.all([getTokenMeta(), getPrices()]);
  const sizes = await storageSizes(c);
  if (!sizes.length) throw new CollectionError('Upload a valid zip first');
  const conn = getConnection();
  const nameLength = Math.max(1, Number(c.name_length) || 32);
  const supply = c.supply;
  const hidden = Boolean(c.hidden);

  const standard = c.standard ?? 'core';
  const rent = (bytes) => conn.getMinimumBalanceForRentExemption(bytes).then(BigInt);
  const [feeBig, feeSmall, feeReveal] = await Promise.all([deployerTxFee(400_000), deployerTxFee(150_000), deployerTxFee(200_000)]);
  const storage = await quoteSizes(sizes);

  let machineRent = 0n; // Candy Machine + Guard (refunded at close) or the merkle tree (kept: it holds the NFTs)
  let refundableRent = 0n;
  let collectionRent = 0n;
  let extraRent = 0n; // lookup table (legacy), tree config (compressed)
  let lineTxs = 0;
  let linesPerTx = 0;
  let setupTxs = 2;
  let closeTxs = 5;
  let tree = null;
  if (standard === 'compressed') {
    tree = treeParams(supply);
    machineRent = await rent(getMerkleTreeSize(tree.depth, tree.buffer, tree.canopy));
    extraRent = (await rent(96)) + (await rent(56 + 32 * 30)); // tree config + lookup table
    collectionRent = await rent(900);
    setupTxs = 4;
    closeTxs = 3;
  } else if (standard === 'core' && c.mint_mode === 'pick') {
    // Buyers pick their NFT: no Candy Machine, the server mints the chosen item into the collection.
    collectionRent = await rent(900);
    setupTxs = 1;
    closeTxs = 3;
  } else {
    const cmBytes = hidden ? getCandyMachineSize(supply, null) : getCandyMachineSize(supply, { nameLength, uriLength: URI_LENGTH });
    if (cmBytes > CM_MAX_BYTES) throw new CollectionError('This collection has too many items for one launch. Split it into smaller collections.');
    const perLine = 8 + nameLength + URI_LENGTH;
    linesPerTx = Math.max(1, Math.min(40, Math.floor(LINE_BUDGET_BYTES / perLine)));
    lineTxs = hidden ? 0 : Math.ceil(supply / linesPerTx);
    machineRent = (await rent(cmBytes)) + (await rent(1500));
    refundableRent = machineRent;
    if (standard === 'legacy') {
      // collection NFT: mint + metadata + master edition + token account; lookup table for the big mint transaction
      collectionRent = (await rent(82)) + (await rent(679)) + (await rent(282)) + (await rent(165));
      extraRent = await rent(56 + 32 * 40);
      setupTxs = 4;
      // every legacy NFT carries its own update authority, handed to the creator at close (4 per transaction)
      closeTxs = 5 + Math.ceil(supply / 4);
    } else {
      collectionRent = await rent(900);
    }
  }
  const revealTxs = hidden ? Math.ceil(supply / REVEAL_PER_TX) : 0;
  const placeholderBytes = Buffer.byteLength(hiddenName(c.name), 'utf8') - 6 + String(supply).length;
  const revealRent = hidden && standard === 'core' ? BigInt(supply) * BigInt(Math.max(0, nameLength - placeholderBytes) + 4) * RENT_PER_BYTE : 0n;

  if (c.escrow) closeTxs += 2; // the two escrow payouts
  const networkFees = feeBig * BigInt(setupTxs) + feeSmall * BigInt(lineTxs + closeTxs + 1);
  const txFees = networkFees + feeReveal * BigInt(revealTxs);
  const base = storage + machineRent + collectionRent + extraRent + txFees + revealRent;
  const buffer = base / 10n > 10_000_000n ? base / 10n : 10_000_000n;
  const deposit = base + buffer;

  // Launch fee: the set amount for every started 1,000 NFTs ($10 for up to 1,000, $20 up to 2,000, …).
  const feeBlocks = Math.max(1, Math.ceil(supply / 1000));
  const launchFeeCents = Math.round(settings.launchFeeUsd * 100) * feeBlocks;
  const launchFeeRaw = centsToRaw(launchFeeCents, prices.token, meta.decimals);
  const { treasury, burn } = splitFee(launchFeeRaw, 10000);
  const usd = (l) => Number(((Number(l) / 1e9) * prices.sol).toFixed(2));
  const q = {
    supply,
    hidden,
    standard,
    mintMode: c.mint_mode ?? 'random',
    tree,
    lineTxs,
    linesPerTx,
    revealTxs,
    txCount: setupTxs + lineTxs + closeTxs + 1,
    nameLength,
    uriLength: URI_LENGTH,
    storageLamports: storage.toString(),
    rentLamports: machineRent.toString(),
    rentRefundable: refundableRent > 0n,
    collectionRentLamports: (collectionRent + extraRent).toString(),
    revealLamports: (revealRent + feeReveal * BigInt(revealTxs)).toString(),
    networkFeesLamports: networkFees.toString(),
    bufferLamports: buffer.toString(),
    depositLamports: deposit.toString(),
    depositUsd: usd(deposit),
    launchFeeUsd: launchFeeCents / 100,
    launchFeePer1000Usd: settings.launchFeeUsd,
    launchFeeBlocks: feeBlocks,
    launchFeeRaw: launchFeeRaw.toString(),
    launchFeeTreasuryRaw: treasury.toString(),
    launchFeeBurnRaw: burn.toString(),
    launchFeeTokens: formatTokens(launchFeeRaw, meta.decimals, 2),
    solPriceUsd: prices.sol,
    tokenPriceUsd: prices.token,
    quotedAt: new Date().toISOString(),
  };
  await query('UPDATE collections SET quote = ? WHERE id = ?', [JSON.stringify(q), c.id]);
  return q;
}

export async function getQuote(user, id) {
  return buildQuote(await getOwnedCollection(user, id));
}

/**
 * Builds the launch payment for the creator's wallet to sign: SOL deposit to the deployer, launch fee
 * in tokens (half treasury, half burned), and token accounts for every payout wallet (so mints can pay
 * them). If the wallet is short of tokens, returns { needTopUp } so the app buys them with SOL first.
 */
export async function prepareLaunchPayment(user, id) {
  const c = await getOwnedCollection(user, id);
  if (c.status !== 'READY') throw new CollectionError(c.status === 'PAID' ? 'Already paid' : 'Upload a valid zip first');
  if (user.wallet_address !== c.creator_wallet) throw new CollectionError('Pay from the wallet that created this collection');
  if (c.end_at && new Date(c.end_at).getTime() < Date.now() + 2 * 3600_000) throw new CollectionError('The mint ends too soon. Move the last phase later first.');
  const wallet = c.creator_wallet;
  const q = await buildQuote(c);
  const [meta, prices, payouts] = await Promise.all([getTokenMeta(), getPrices(), getPayouts(c)]);
  const feeRaw = BigInt(q.launchFeeRaw);
  const deposit = BigInt(q.depositLamports);

  const tokenBal = await getTokenRaw(wallet, meta.mint, meta.tokenProgram);
  if (tokenBal < feeRaw) {
    const shortUsd = (Number(feeRaw - tokenBal) / 10 ** meta.decimals) * prices.token;
    return { needTopUp: { cents: Math.max(100, Math.ceil(shortUsd * 100) + 1) }, quote: q };
  }
  const sol = await getLamports(wallet);
  if (sol < deposit + SETUP_RESERVE) {
    throw new CollectionError(`Not enough SOL. The launch needs ${formatSol(deposit + SETUP_RESERVE)} SOL (deposit + network fees); your wallet has ${formatSol(sol)}.`);
  }

  const payer = new PublicKey(wallet);
  const mint = new PublicKey(meta.mint);
  const program = tokenProgramId(meta.tokenProgram);
  const treasury = treasuryPublicKey();
  const payerAta = getAssociatedTokenAddressSync(mint, payer, true, program);
  const treasuryAta = getAssociatedTokenAddressSync(mint, treasury, true, program);
  const treasuryRaw = BigInt(q.launchFeeTreasuryRaw);
  const burnRaw = BigInt(q.launchFeeBurnRaw);
  const ixs = [
    SystemProgram.transfer({ fromPubkey: payer, toPubkey: deployerKeypair().publicKey, lamports: deposit }),
    createAssociatedTokenAccountIdempotentInstruction(payer, treasuryAta, treasury, mint, program),
  ];
  // Protected launch: the escrow's token account, so every mint can pay the creator's share into it.
  if (c.escrow) {
    const escrow = escrowKeypair().publicKey;
    ixs.push(createAssociatedTokenAccountIdempotentInstruction(payer, getAssociatedTokenAddressSync(mint, escrow, true, program), escrow, mint, program));
  }
  // Bonding curve: the pool's token account, so every mint can pay the pool its half.
  if (c.pricing === 'curve') {
    const pool = poolKeypair().publicKey;
    ixs.push(createAssociatedTokenAccountIdempotentInstruction(payer, getAssociatedTokenAddressSync(mint, pool, true, program), pool, mint, program));
  }
  for (const p of payouts) {
    if (p.wallet === wallet) continue;
    const owner = new PublicKey(p.wallet);
    ixs.push(createAssociatedTokenAccountIdempotentInstruction(payer, getAssociatedTokenAddressSync(mint, owner, true, program), owner, mint, program));
  }
  if (treasuryRaw > 0n) ixs.push(await transferIx(payerAta, mint, treasuryAta, payer, treasuryRaw, meta.decimals, program));
  if (burnRaw > 0n) ixs.push(createBurnCheckedInstruction(payerAta, mint, payer, burnRaw, meta.decimals, [], program));
  const built = await buildTransaction({ payer, instructions: ixs, computeUnits: 150_000, reference: true });
  const sim = await simulateTransaction(built.transaction);
  if (!sim.ok) {
    await txLog({ userId: user.id, kind: 'LAUNCH', refId: id, stage: 'simulate', ok: false, message: explainTxError(sim.err, sim.logs), details: { err: sim.err, logs: sim.logs.slice(-15) } });
    throw new CollectionError(explainTxError(sim.err, sim.logs));
  }
  const payId = randomUUID();
  await query(
    `INSERT INTO launch_payments (id, collection_id, user_id, wallet, deposit_lamports, fee_raw, fee_treasury_raw, fee_burn_raw, message_hash, reference)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [payId, id, user.id, wallet, deposit.toString(), feeRaw.toString(), treasuryRaw.toString(), burnRaw.toString(), messageHash(built.transaction), built.reference]
  );
  await txLog({ userId: user.id, kind: 'LAUNCH', refId: payId, stage: 'prepare', ok: true, message: `Launch payment prepared for ${c.name}`, details: q });
  return {
    id: payId,
    transaction: built.transaction,
    quote: q,
    summary: `Pay ${formatSol(deposit)} SOL deposit (≈ $${q.depositUsd}) + ${q.launchFeeTokens} $${meta.symbol} launch fee (≈ $${q.launchFeeUsd})`,
  };
}

/**
 * Books a launch payment that landed (once, whoever gets here first: the site or the worker).
 * The collection then starts launching; a payment for a collection that's gone is flagged for a refund.
 */
async function confirmLaunchPayment(p, signature) {
  const r = await query("UPDATE launch_payments SET status = 'CONFIRMED', signature = ?, confirmed_at = NOW() WHERE id = ? AND status = 'PENDING'", [signature, p.id]);
  if (!r.affectedRows) return false;
  const started = await query(
    `UPDATE collections SET status = 'PAID', status_message = NULL, deposit_lamports = ?, spent_lamports = 0, launch_fee_raw = ?,
       paid_signature = ?, paid_at = NOW(), attempts = 0, retry_at = NULL WHERE id = ? AND status = 'READY'`,
    [p.deposit_lamports, p.fee_raw, signature, p.collection_id]
  );
  if (!started.affectedRows) {
    await txLog({ userId: p.user_id, kind: 'LAUNCH', refId: p.id, stage: 'orphan-payment', ok: false, message: `Launch payment ${signature} landed but its collection can't launch: refund ${p.deposit_lamports} lamports to ${p.wallet} by hand`, details: { signature } });
  }
  await query(
    `INSERT IGNORE INTO fee_ledger (tx_signature, kind, payer_wallet, gross_raw, fee_bps, fee_raw, treasury_raw, burn_raw, holder)
     VALUES (?, 'launch', ?, ?, 10000, ?, ?, ?, 0)`,
    [signature, p.wallet, p.fee_raw, p.fee_raw, p.fee_treasury_raw, p.fee_burn_raw]
  );
  await txLog({ userId: p.user_id, kind: 'LAUNCH', refId: p.id, stage: 'confirm', ok: true, message: `Confirmed ${signature}`, details: { signature } });
  return true;
}

/** Worker: launch payments signed but never sent back through the site. Find them on chain and book them, or drop them. */
export async function settleStaleLaunchPayments() {
  const rows = await query(
    "SELECT * FROM launch_payments WHERE status = 'PENDING' AND created_at < UTC_TIMESTAMP() - INTERVAL 150 SECOND ORDER BY created_at LIMIT 10"
  );
  for (const p of rows) {
    const found = await findByReference(p.reference).catch(() => undefined);
    if (found === undefined) continue;
    if (found?.signature) await confirmLaunchPayment(p, found.signature);
    else await query("UPDATE launch_payments SET status = 'FAILED', error = 'Not sent' WHERE id = ? AND status = 'PENDING'", [p.id]);
  }
  return rows.length > 0;
}

export async function submitLaunchPayment(user, payId, signed) {
  const [p] = await query('SELECT * FROM launch_payments WHERE id = ? AND user_id = ?', [payId, user.id]);
  if (!p) throw new CollectionError('Not found');
  if (p.status !== 'PENDING') throw new CollectionError(p.status === 'CONFIRMED' ? 'Already paid' : p.error ?? 'This one failed, start again');
  if (Date.now() - new Date(p.created_at).getTime() > 3 * 60_000) {
    await query("UPDATE launch_payments SET status = 'FAILED', error = 'Expired' WHERE id = ? AND status = 'PENDING'", [payId]);
    throw new CollectionError('That took too long. Start again.');
  }
  let hash;
  try {
    hash = messageHash(signed);
  } catch {
    throw new CollectionError('Invalid signed transaction');
  }
  if (hash !== p.message_hash) throw new CollectionError("That transaction doesn't match the one we prepared");
  const [c] = await query('SELECT status FROM collections WHERE id = ?', [p.collection_id]);
  if (c?.status !== 'READY') throw new CollectionError(c?.status === 'DELETING' || !c ? 'This collection was cancelled' : 'This collection is already paid');
  let signature;
  try {
    signature = await sendSignedTransaction(signed, p.wallet);
  } catch (e) {
    await query("UPDATE launch_payments SET status = 'FAILED', error = ? WHERE id = ? AND status = 'PENDING'", [String(e.message).slice(0, 1000), payId]);
    await txLog({ userId: user.id, kind: 'LAUNCH', refId: payId, stage: 'send', ok: false, message: e.message, details: { raw: e.raw, logs: e.logs?.slice?.(-20) } });
    throw new CollectionError(e.message);
  }
  await confirmLaunchPayment(p, signature);
  return signature;
}
