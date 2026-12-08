import bs58 from 'bs58';
import nacl from 'tweetnacl';
import { query } from './db';
import { collectionAssets } from './das';
import { getCollection } from './collections';
import { marketKeypair } from './keys';
import { getConnection, getLamports, getTokenRaw, isWalletAddress } from './solana';
import { getTokenMeta } from './token-market';
import { NameError, toWallet } from './sns';
import { getPrices } from './price';

/*
 * Candybook DAO (dao.candybook.fun).
 *
 * - Only holders of the DAO collection (set in /admin > DAO) vote. Each NFT's vote is weighted by its
 *   rarity rank: top 1% x5, top 10% x3, top 30% x2, the rest x1.
 * - NFTs listed on the Candybook marketplace still count for their seller; NFTs in a sell-back pool count
 *   for nobody.
 * - Holders can hand their power to another wallet (delegation). It's applied when a vote opens.
 * - A proposal is reviewed by the team, then opens for N hours. Its voting power is fixed by a snapshot
 *   taken at that moment, so buying NFTs mid-vote changes nothing.
 * - Votes are messages the wallet signs (no transaction, no gas). The signed text and signature are
 *   stored and public, so anyone can check every vote. A holder can change their vote until it closes.
 * - A vote passes when enough of the power voted (the quorum) and the winning option leads. Abstain
 *   counts toward the quorum only. Passed treasury requests are paid by the treasury multisig, and the
 *   team links the payment here.
 */

export class DaoError extends Error {}

export const TIERS = [
  { maxPct: 1, weight: 5, label: 'Top 1%' },
  { maxPct: 10, weight: 3, label: 'Top 10%' },
  { maxPct: 30, weight: 2, label: 'Top 30%' },
  { maxPct: 100, weight: 1, label: 'Everyone else' },
];

/** Voting weight of an NFT by its rarity rank (1 = rarest). Unranked NFTs count 1. */
export function weightFor(rank, supply) {
  if (!rank || !supply) return 1;
  const pct = (Number(rank) / Number(supply)) * 100;
  return TIERS.find((t) => pct <= t.maxPct)?.weight ?? 1;
}

/** A wallet address, or the wallet a Solana name (devswitch.sol) points to. */
async function named(v) {
  try {
    return await toWallet(v);
  } catch (e) {
    if (e instanceof NameError) throw new DaoError(e.message);
    throw e;
  }
}


const MAX_OPEN_PER_WALLET = 3;
const VOTE_MSG_TTL_MS = 10 * 60_000;
const KEYS = ['dao_collection', 'dao_treasury', 'dao_treasury_url', 'dao_quorum_pct', 'dao_propose_min', 'dao_review', 'dao_perks', 'dao_discord'];

// ── settings ──

let settingsCache = { at: 0, value: null };

/** DAO settings (from /admin > DAO). */
export async function daoSettings(fresh = false) {
  if (!fresh && settingsCache.value && Date.now() - settingsCache.at < 15_000) return settingsCache.value;
  const rows = await query(`SELECT k, v FROM settings WHERE k IN (${KEYS.map(() => '?').join(', ')})`, KEYS).catch(() => []);
  const m = Object.fromEntries(rows.map((r) => [r.k, r.v]));
  let perks = [];
  try {
    perks = JSON.parse(m.dao_perks || '[]');
  } catch {
    perks = [];
  }
  const value = {
    collectionId: m.dao_collection || '',
    treasury: m.dao_treasury || '',
    treasuryUrl: m.dao_treasury_url || '',
    quorumPct: clampInt(m.dao_quorum_pct, 1, 100, 10),
    proposeMin: clampInt(m.dao_propose_min, 1, 1000, 1),
    review: m.dao_review !== '0',
    perks: Array.isArray(perks) ? perks : [],
    discord: m.dao_discord || process.env.DAO_DISCORD_WEBHOOK || '',
  };
  settingsCache = { at: Date.now(), value };
  return value;
}

function clampInt(v, min, max, dflt) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && v !== '' && v != null ? Math.min(max, Math.max(min, n)) : dflt;
}

/** Saves DAO settings (admin). */
export async function saveDaoSettings(values) {
  const out = {};
  if ('collectionId' in values) {
    const id = String(values.collectionId ?? '').trim();
    if (id) {
      const c = await getCollection(id);
      if (!c || !c.collection_address || Number(c.external)) throw new DaoError('Pick a Candybook collection that has launched');
    }
    out.dao_collection = id;
  }
  if ('treasury' in values) {
    const t = String(values.treasury ?? '').trim() ? await named(String(values.treasury).trim()) : '';
    if (t && !isWalletAddress(t)) throw new DaoError('The treasury must be a Solana address');
    out.dao_treasury = t;
  }
  if ('treasuryUrl' in values) {
    const u = String(values.treasuryUrl ?? '').trim();
    if (u && !/^https:\/\/\S+$/i.test(u)) throw new DaoError('The treasury link must start with https://');
    out.dao_treasury_url = u.slice(0, 300);
  }
  if ('quorumPct' in values) out.dao_quorum_pct = String(clampInt(values.quorumPct, 1, 100, 10));
  if ('proposeMin' in values) out.dao_propose_min = String(clampInt(values.proposeMin, 1, 1000, 1));
  if ('review' in values) out.dao_review = values.review ? '1' : '0';
  if ('discord' in values) {
    const d = String(values.discord ?? '').trim();
    if (d && !/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\//.test(d)) throw new DaoError('That isn’t a Discord webhook link');
    out.dao_discord = d;
  }
  if ('perks' in values) {
    const list = (Array.isArray(values.perks) ? values.perks : [])
      .map((p) => ({ title: String(p?.title ?? '').trim().slice(0, 60), url: String(p?.url ?? '').trim().slice(0, 300), note: String(p?.note ?? '').trim().slice(0, 160) }))
      .filter((p) => p.title || p.url);
    for (const p of list) if (!p.title || !/^https:\/\/\S+$/i.test(p.url)) throw new DaoError('Each holder perk needs a title and an https:// link');
    out.dao_perks = JSON.stringify(list.slice(0, 12));
  }
  for (const [k, v] of Object.entries(out)) {
    await query('INSERT INTO settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [k, v]);
  }
  settingsCache = { at: 0, value: null };
  holdersCache = { at: 0, key: '', value: null };
  return daoSettings(true);
}

/** The DAO collection row (null until set). */
export async function daoCollection() {
  const s = await daoSettings();
  return s.collectionId ? getCollection(s.collectionId) : null;
}

// ── voting power ──

let holdersCache = { at: 0, key: '', value: null };

/**
 * Current holders of the DAO collection: Map(wallet -> { nfts: [{ id, name, rank, weight }], power }).
 * Read from the NFT index (cached for a minute). Listed NFTs count for their seller.
 */
export async function currentHolders(c, { fresh = false } = {}) {
  if (!c?.collection_address) return new Map();
  if (!fresh && holdersCache.key === c.id && holdersCache.value && Date.now() - holdersCache.at < 60_000) return holdersCache.value;
  const assets = await collectionAssets(c.collection_address);
  let market = null;
  try {
    market = marketKeypair().publicKey.toBase58();
  } catch {
    market = null; // no marketplace wallet configured: nothing is held by the market
  }
  const listed = new Map(
    (await query("SELECT asset, seller_wallet FROM market_listings WHERE collection_id = ? AND status = 'ACTIVE'", [c.id]).catch(() => [])).map((r) => [r.asset, r.seller_wallet])
  );
  // While a hidden collection's art is still hidden, every NFT counts the same and no art is shown.
  const secret = Number(c.hidden) && !c.revealed_at;
  const items = secret ? [] : await query('SELECT name, rarity_rank, image_cdn FROM collection_items WHERE collection_id = ?', [c.id]);
  const ranks = new Map(items.map((r) => [r.name, r.rarity_rank]));
  const images = new Map(items.map((r) => [r.name, r.image_cdn]));
  const supply = Number(c.supply) || ranks.size;
  const out = new Map();
  for (const a of assets) {
    const owner = market && a.owner === market ? listed.get(a.id) : a.owner;
    if (!owner) continue; // held by the market for nobody, or in a sell-back pool
    const rank = ranks.get(a.name) ?? null;
    const weight = weightFor(rank, supply);
    const h = out.get(owner) ?? { nfts: [], power: 0 };
    h.nfts.push({ id: a.id, name: a.name, rank, weight, image: images.get(a.name) ?? null, listed: Boolean(market) && a.owner === market });
    h.power += weight;
    out.set(owner, h);
  }
  holdersCache = { at: Date.now(), key: c.id, value: out };
  return out;
}

/** One wallet's current holdings and power. */
export async function walletPower(c, wallet) {
  const h = (await currentHolders(c)).get(wallet);
  return { nfts: h?.nfts ?? [], power: h?.power ?? 0 };
}

/** Fixes every wallet's voting power for a proposal (delegations applied). Returns the total power. */
async function takeSnapshot(proposalId, c) {
  const holders = await currentHolders(c, { fresh: true });
  const dels = new Map((await query('SELECT wallet, delegate FROM dao_delegations')).map((r) => [r.wallet, r.delegate]));
  const rows = new Map(); // wallet -> { nfts, own, delegate, power }
  const row = (w) => rows.get(w) ?? (rows.set(w, { nfts: 0, own: 0, delegate: null, power: 0 }), rows.get(w));
  let total = 0;
  for (const [wallet, h] of holders) {
    const r = row(wallet);
    r.nfts = h.nfts.length;
    r.own = h.power;
    total += h.power;
    const to = dels.get(wallet);
    if (to && to !== wallet) {
      r.delegate = to;
      row(to).power += h.power;
    } else {
      r.power += h.power;
    }
  }
  await query('DELETE FROM dao_snapshots WHERE proposal_id = ?', [proposalId]);
  const list = [...rows.entries()];
  for (let i = 0; i < list.length; i += 500) {
    const chunk = list.slice(i, i + 500);
    await query(
      `INSERT INTO dao_snapshots (proposal_id, wallet, nfts, own_power, delegate, power) VALUES ${chunk.map(() => '(?, ?, ?, ?, ?, ?)').join(', ')}`,
      chunk.flatMap(([w, r]) => [proposalId, w, r.nfts, r.own, r.delegate, r.power])
    );
  }
  return total;
}

// ── delegation ──

export async function setDelegate(wallet, to) {
  if (!isWalletAddress(wallet)) throw new DaoError('Sign in with a Solana wallet first');
  let target = String(to ?? '').trim();
  if (target) target = await named(target);
  if (!target) {
    await query('DELETE FROM dao_delegations WHERE wallet = ?', [wallet]);
    return { delegate: null };
  }
  if (!isWalletAddress(target)) throw new DaoError('That isn’t a Solana wallet address');
  if (target === wallet) throw new DaoError('You can’t delegate to yourself');
  const [back] = await query('SELECT 1 FROM dao_delegations WHERE wallet = ? AND delegate = ?', [target, wallet]);
  if (back) throw new DaoError('That wallet has delegated to you, so you can’t delegate back to it');
  await query('INSERT INTO dao_delegations (wallet, delegate) VALUES (?, ?) ON DUPLICATE KEY UPDATE delegate = VALUES(delegate)', [wallet, target]);
  return { delegate: target };
}

// ── proposals ──

const ABSTAIN = 'Abstain';

function parseOptions(raw) {
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

/** Status shown to people: pending, rejected, active, passed, failed, no-quorum, cancelled, executed. */
function phaseOf(p, tally, now = new Date()) {
  if (p.status === 'PENDING') return 'pending';
  if (p.status === 'REJECTED') return 'rejected';
  if (p.status === 'CANCELLED') return 'cancelled';
  if (p.status === 'EXECUTED') return 'executed';
  if (p.end_at && now < new Date(p.end_at)) return 'active';
  if (!tally.quorumMet) return 'no-quorum';
  return tally.winner != null ? 'passed' : 'failed';
}

async function tallyOf(p) {
  const options = parseOptions(p.options);
  const rows = await query('SELECT choice, SUM(power) AS power, COUNT(*) AS n FROM dao_votes WHERE proposal_id = ? GROUP BY choice', [p.id]);
  const per = options.map((label, i) => {
    const r = rows.find((x) => Number(x.choice) === i);
    return { label, power: Number(r?.power ?? 0), voters: Number(r?.n ?? 0), abstain: i === options.length - 1 };
  });
  const voted = per.reduce((s, o) => s + o.power, 0);
  const total = Number(p.total_power);
  const quorumNeed = Math.ceil((total * Number(p.quorum_pct)) / 100);
  const quorumMet = total > 0 && voted >= quorumNeed;
  const counted = per.filter((o) => !o.abstain);
  const top = Math.max(0, ...counted.map((o) => o.power));
  const leaders = counted.filter((o) => o.power === top && top > 0);
  let winner = null;
  if (quorumMet && leaders.length === 1) {
    // basic: For must beat Against; choice: the single top option wins.
    winner = p.kind === 'basic' ? (counted[0].power > counted[1].power ? 0 : null) : per.indexOf(leaders[0]);
  }
  return { options: per, voted, voters: per.reduce((s, o) => s + o.voters, 0), total, quorumNeed, quorumMet, winner };
}

async function view(p, { full = false } = {}) {
  const tally = await tallyOf(p);
  const v = {
    id: p.id,
    title: p.title,
    kind: p.kind,
    author: p.wallet,
    phase: phaseOf(p, tally),
    startAt: p.start_at,
    endAt: p.end_at,
    createdAt: p.created_at,
    durationHours: p.duration_hours,
    quorumPct: p.quorum_pct,
    ask: p.ask_amount != null ? { amount: Number(p.ask_amount), token: p.ask_token, to: p.ask_to } : null,
    executedTx: p.executed_tx,
    reviewNote: p.status === 'REJECTED' ? p.review_note : null,
    tally,
  };
  if (full) v.body = p.body;
  else v.excerpt = String(p.body).replace(/\s+/g, ' ').slice(0, 180);
  return v;
}

const PUBLIC = "status IN ('ACTIVE', 'EXECUTED', 'CANCELLED')";

/** Proposals for the list: { active, ended, mine (incl. in review) }. */
export async function listProposals({ wallet = null, page = 1, limit = 12 } = {}) {
  const active = await query(`SELECT * FROM dao_proposals WHERE status = 'ACTIVE' AND end_at > UTC_TIMESTAMP() ORDER BY end_at ASC LIMIT 50`);
  const [[{ n }], ended] = await Promise.all([
    query(`SELECT COUNT(*) AS n FROM dao_proposals WHERE ${PUBLIC} AND NOT (status = 'ACTIVE' AND end_at > UTC_TIMESTAMP())`),
    query(
      `SELECT * FROM dao_proposals WHERE ${PUBLIC} AND NOT (status = 'ACTIVE' AND end_at > UTC_TIMESTAMP()) ORDER BY COALESCE(end_at, created_at) DESC LIMIT ${Number(limit)} OFFSET ${Number((page - 1) * limit)}`
    ),
  ]);
  const mine = wallet ? await query("SELECT * FROM dao_proposals WHERE wallet = ? AND status IN ('PENDING', 'REJECTED') ORDER BY created_at DESC LIMIT 10", [wallet]) : [];
  return {
    active: await Promise.all(active.map((p) => view(p))),
    ended: await Promise.all(ended.map((p) => view(p))),
    mine: await Promise.all(mine.map((p) => view(p))),
    total: Number(n),
    page,
    pages: Math.max(1, Math.ceil(Number(n) / limit)),
  };
}

/** One proposal with its votes and comments. Proposals in review are visible to their author and admins only. */
export async function getProposal(id, { wallet = null, admin = false } = {}) {
  const [p] = await query('SELECT * FROM dao_proposals WHERE id = ?', [Number(id) || 0]);
  if (!p || (['PENDING', 'REJECTED'].includes(p.status) && p.wallet !== wallet && !admin)) throw new DaoError('Proposal not found');
  const v = await view(p, { full: true });
  const votes = await query('SELECT wallet, choice, power, message, signature, updated_at FROM dao_votes WHERE proposal_id = ? ORDER BY power DESC, updated_at ASC LIMIT 500', [p.id]);
  v.votes = votes.map((r) => ({ wallet: r.wallet, choice: Number(r.choice), power: Number(r.power), message: r.message, signature: r.signature, at: r.updated_at }));
  const comments = await query(`SELECT id, wallet, body, created_at, hidden FROM dao_comments WHERE proposal_id = ? ${admin ? '' : 'AND hidden = 0'} ORDER BY created_at ASC LIMIT 300`, [p.id]);
  v.comments = comments.map((r) => ({ id: r.id, wallet: r.wallet, body: r.body, at: r.created_at, hidden: Boolean(r.hidden) }));
  if (wallet) {
    const [s] = await query('SELECT nfts, own_power, delegate, power FROM dao_snapshots WHERE proposal_id = ? AND wallet = ?', [p.id, wallet]);
    const [mv] = await query('SELECT choice FROM dao_votes WHERE proposal_id = ? AND wallet = ?', [p.id, wallet]);
    v.me = { nfts: Number(s?.nfts ?? 0), ownPower: Number(s?.own_power ?? 0), delegate: s?.delegate ?? null, power: Number(s?.power ?? 0), choice: mv ? Number(mv.choice) : null };
  }
  return v;
}

/** A holder creates a proposal. It waits for review (or opens at once when review is off). */
export async function createProposal(user, input) {
  const wallet = user.wallet_address;
  if (!isWalletAddress(wallet)) throw new DaoError('Sign in with a Solana wallet first');
  const s = await daoSettings();
  const c = await daoCollection();
  if (!c) throw new DaoError('The DAO isn’t set up yet');
  const { nfts } = await walletPower(c, wallet);
  if (nfts.length < s.proposeMin) throw new DaoError(`You need at least ${s.proposeMin} ${c.name} NFT${s.proposeMin === 1 ? '' : 's'} to make a proposal`);
  const [{ open }] = await query(
    "SELECT COUNT(*) AS open FROM dao_proposals WHERE wallet = ? AND (status = 'PENDING' OR (status = 'ACTIVE' AND end_at > UTC_TIMESTAMP()))",
    [wallet]
  );
  if (Number(open) >= MAX_OPEN_PER_WALLET) throw new DaoError(`You already have ${MAX_OPEN_PER_WALLET} proposals open or in review`);

  const title = String(input.title ?? '').replace(/\s+/g, ' ').trim();
  const body = String(input.body ?? '').trim();
  if (title.length < 5 || title.length > 120) throw new DaoError('Give it a title of 5 to 120 characters');
  if (body.length < 20 || body.length > 8000) throw new DaoError('Describe it in 20 to 8,000 characters');
  const kind = input.kind === 'choice' ? 'choice' : 'basic';
  let options;
  if (kind === 'basic') options = ['For', 'Against', ABSTAIN];
  else {
    const list = (Array.isArray(input.options) ? input.options : []).map((o) => String(o ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean);
    const uniq = [...new Set(list.map((o) => o.slice(0, 60)))].filter((o) => o.toLowerCase() !== 'abstain');
    if (uniq.length < 2 || uniq.length > 6) throw new DaoError('Give 2 to 6 different options');
    options = [...uniq, ABSTAIN];
  }
  const hours = Math.round(Number(input.durationHours));
  if (!Number.isFinite(hours) || hours < 24 || hours > 14 * 24) throw new DaoError('Votes run from 1 to 14 days');
  let ask = null;
  if (input.ask && (input.ask.amount || input.ask.to)) {
    const amount = Number(input.ask.amount);
    const token = input.ask.token === 'TOKEN' ? 'TOKEN' : 'SOL';
    const to = await named(String(input.ask.to ?? '').trim());
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1e12) throw new DaoError('Enter how much the treasury should pay');
    if (!isWalletAddress(to)) throw new DaoError('Enter the wallet the treasury should pay');
    ask = { amount, token, to };
  }
  const r = await query(
    `INSERT INTO dao_proposals (wallet, user_id, title, body, kind, options, duration_hours, ask_amount, ask_token, ask_to, quorum_pct)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [wallet, user.id, title, body, kind, JSON.stringify(options), hours, ask?.amount ?? null, ask?.token ?? null, ask?.to ?? null, s.quorumPct]
  );
  const id = r.insertId;
  if (!s.review) await openProposal(id);
  return { id };
}

/** Opens a proposal for voting: snapshot now, closes after its duration. */
export async function openProposal(id) {
  const [p] = await query('SELECT * FROM dao_proposals WHERE id = ?', [id]);
  if (!p || p.status !== 'PENDING') throw new DaoError('Only a proposal in review can be opened');
  const c = await daoCollection();
  if (!c) throw new DaoError('Set the DAO collection first');
  const s = await daoSettings();
  const total = await takeSnapshot(p.id, c);
  if (!total) throw new DaoError('Nobody holds the DAO collection yet, so there’s no one to vote');
  await query(
    `UPDATE dao_proposals SET status = 'ACTIVE', start_at = UTC_TIMESTAMP(), end_at = UTC_TIMESTAMP() + INTERVAL duration_hours HOUR,
       total_power = ?, quorum_pct = ? WHERE id = ? AND status = 'PENDING'`,
    [total, s.quorumPct, p.id]
  );
  notifySoon();
  return { id: p.id, totalPower: total };
}

/** Admin review and follow-up: open, reject, cancel, mark executed (with the treasury payment). */
export async function adminAction(id, action, { note = '', tx = '' } = {}) {
  const [p] = await query('SELECT * FROM dao_proposals WHERE id = ?', [Number(id) || 0]);
  if (!p) throw new DaoError('Proposal not found');
  if (action === 'open') return openProposal(p.id);
  if (action === 'reject') {
    if (p.status !== 'PENDING') throw new DaoError('Only a proposal in review can be rejected');
    await query("UPDATE dao_proposals SET status = 'REJECTED', review_note = ? WHERE id = ?", [String(note).slice(0, 300) || null, p.id]);
    return { ok: true };
  }
  if (action === 'cancel') {
    if (!['PENDING', 'ACTIVE'].includes(p.status)) throw new DaoError('That proposal can’t be cancelled');
    await query("UPDATE dao_proposals SET status = 'CANCELLED', review_note = ? WHERE id = ?", [String(note).slice(0, 300) || null, p.id]);
    return { ok: true };
  }
  if (action === 'executed') {
    const v = await view(p);
    if (v.phase !== 'passed') throw new DaoError('Only a proposal that passed can be marked done');
    const sig = String(tx).trim();
    if (sig && !/^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(sig)) throw new DaoError('That isn’t a transaction signature');
    await query("UPDATE dao_proposals SET status = 'EXECUTED', executed_tx = ? WHERE id = ?", [sig || null, p.id]);
    treasuryCache.at = 0; // show the payment on the treasury page at once
    return { ok: true };
  }
  throw new DaoError('Unknown action');
}

/** Proposals for the admin queue. */
export async function adminProposals() {
  const rows = await query(
    `SELECT * FROM dao_proposals ORDER BY FIELD(status, 'PENDING', 'ACTIVE', 'EXECUTED', 'CANCELLED', 'REJECTED'), created_at DESC LIMIT 100`
  );
  return Promise.all(rows.map((p) => view(p)));
}

// ── voting ──

/** The exact text a wallet signs to vote. */
export function voteMessage(p, choiceLabel, wallet, issued) {
  return ['Candybook DAO vote', '', `Proposal #${p.id}: ${p.title}`, `My vote: ${choiceLabel}`, `Wallet: ${wallet}`, `Issued: ${issued}`].join('\n');
}

/** Text to sign for a vote (the client signs exactly this). */
export async function voteRequest(user, id, choice) {
  const [p] = await query('SELECT * FROM dao_proposals WHERE id = ?', [Number(id) || 0]);
  if (!p) throw new DaoError('Proposal not found');
  const options = parseOptions(p.options);
  const i = Number(choice);
  if (!Number.isInteger(i) || i < 0 || i >= options.length) throw new DaoError('Pick an option');
  return { message: voteMessage(p, options[i], user.wallet_address, new Date().toISOString()) };
}

/** Records a signed vote (or changes an earlier one). */
export async function castVote(user, id, { choice, message, signature }) {
  const wallet = user.wallet_address;
  if (!isWalletAddress(wallet)) throw new DaoError('Sign in with a Solana wallet first');
  const [p] = await query('SELECT * FROM dao_proposals WHERE id = ?', [Number(id) || 0]);
  if (!p) throw new DaoError('Proposal not found');
  if (p.status === 'PENDING') throw new DaoError('Voting hasn’t opened yet');
  if (p.status !== 'ACTIVE' || !p.end_at || new Date() >= new Date(p.end_at)) throw new DaoError('This vote is closed');
  const options = parseOptions(p.options);
  const i = Number(choice);
  if (!Number.isInteger(i) || i < 0 || i >= options.length) throw new DaoError('Pick an option');
  // The signed text must be exactly ours, for this proposal, option and wallet, and recent.
  const issued = /\nIssued: (\S+)$/.exec(String(message ?? ''))?.[1];
  if (!issued || message !== voteMessage(p, options[i], wallet, issued)) throw new DaoError('That vote message doesn’t match. Try again.');
  const age = Date.now() - new Date(issued).getTime();
  if (!(age >= -60_000 && age <= VOTE_MSG_TTL_MS)) throw new DaoError('That signature is too old. Vote again.');
  let ok = false;
  try {
    ok = nacl.sign.detached.verify(new TextEncoder().encode(message), bs58.decode(String(signature)), bs58.decode(wallet));
  } catch {
    ok = false;
  }
  if (!ok) throw new DaoError('The signature isn’t valid for your wallet');
  const [s] = await query('SELECT power, delegate FROM dao_snapshots WHERE proposal_id = ? AND wallet = ?', [p.id, wallet]);
  if (s?.delegate) throw new DaoError(`You had delegated your votes to ${short(s.delegate)} when this vote opened, so they vote for you`);
  if (!s || Number(s.power) <= 0) throw new DaoError('You didn’t hold any NFTs from the DAO collection when this vote opened');
  await query(
    `INSERT INTO dao_votes (proposal_id, wallet, choice, power, message, signature) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE choice = VALUES(choice), power = VALUES(power), message = VALUES(message), signature = VALUES(signature)`,
    [p.id, wallet, i, Number(s.power), message, String(signature)]
  );
  return { ok: true, power: Number(s.power) };
}

const short = (w) => `${w.slice(0, 4)}…${w.slice(-4)}`;

// ── comments ──

export async function addComment(user, id, text) {
  const wallet = user.wallet_address;
  if (!isWalletAddress(wallet)) throw new DaoError('Sign in with a Solana wallet first');
  const [p] = await query("SELECT id, status FROM dao_proposals WHERE id = ? AND status IN ('ACTIVE', 'EXECUTED', 'CANCELLED')", [Number(id) || 0]);
  if (!p) throw new DaoError('Proposal not found');
  const body = String(text ?? '').trim();
  if (body.length < 2 || body.length > 1000) throw new DaoError('Comments are 2 to 1,000 characters');
  const c = await daoCollection();
  const [snap] = await query('SELECT own_power FROM dao_snapshots WHERE proposal_id = ? AND wallet = ?', [p.id, wallet]);
  if (!(Number(snap?.own_power) > 0) && !((await walletPower(c, wallet)).power > 0)) throw new DaoError('Only holders can comment');
  const [{ recent }] = await query('SELECT COUNT(*) AS recent FROM dao_comments WHERE wallet = ? AND created_at > UTC_TIMESTAMP() - INTERVAL 1 MINUTE', [wallet]);
  if (Number(recent) >= 3) throw new DaoError('Slow down a little: try again in a minute');
  const r = await query('INSERT INTO dao_comments (proposal_id, wallet, body) VALUES (?, ?, ?)', [p.id, wallet, body]);
  return { id: r.insertId };
}

export async function hideComment(id, hidden) {
  await query('UPDATE dao_comments SET hidden = ? WHERE id = ?', [hidden ? 1 : 0, Number(id) || 0]);
  return { ok: true };
}

// ── holder page ──

export async function me(user) {
  const wallet = user.wallet_address;
  const s = await daoSettings();
  const c = await daoCollection();
  const { nfts, power } = c ? await walletPower(c, wallet) : { nfts: [], power: 0 };
  const [del] = await query('SELECT delegate FROM dao_delegations WHERE wallet = ?', [wallet]);
  const fromRows = await query('SELECT wallet FROM dao_delegations WHERE delegate = ?', [wallet]);
  const holders = c ? await currentHolders(c) : new Map();
  const received = fromRows.reduce((sum, r) => sum + (holders.get(r.wallet)?.power ?? 0), 0);
  const votes = await query(
    `SELECT v.proposal_id, v.choice, v.power, v.updated_at, p.title, p.options FROM dao_votes v JOIN dao_proposals p ON p.id = v.proposal_id
     WHERE v.wallet = ? ORDER BY v.updated_at DESC LIMIT 20`,
    [wallet]
  );
  return {
    wallet,
    holder: power > 0,
    power,
    nfts: nfts.sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9)),
    delegate: del?.delegate ?? null,
    delegators: fromRows.length,
    receivedPower: received,
    canPropose: nfts.length >= s.proposeMin,
    proposeMin: s.proposeMin,
    perks: power > 0 ? s.perks : [],
    votes: votes.map((v) => ({ proposalId: v.proposal_id, title: v.title, choice: parseOptions(v.options)[Number(v.choice)] ?? '', power: Number(v.power), at: v.updated_at })),
  };
}

// ── overview & treasury ──

let treasuryCache = { at: 0, key: '', value: null };

/** Treasury balances (SOL and $CANDYBOOK, with USD) and recent activity, cached for a minute. */
export async function treasury() {
  const s = await daoSettings();
  if (!s.treasury) return null;
  if (treasuryCache.key === s.treasury && treasuryCache.value && Date.now() - treasuryCache.at < 60_000) return treasuryCache.value;
  const [lamports, meta, prices] = await Promise.all([getLamports(s.treasury).catch(() => 0n), getTokenMeta().catch(() => null), getPrices().catch(() => ({ sol: 0, token: 0 }))]);
  const tokenRaw = meta ? await getTokenRaw(s.treasury, meta.mint, meta.tokenProgram).catch(() => 0n) : 0n;
  const sol = Number(lamports) / 1e9;
  const tokens = meta ? Number(tokenRaw) / 10 ** meta.decimals : 0;
  let activity = [];
  try {
    const { PublicKey } = await import('@solana/web3.js');
    const sigs = await getConnection().getSignaturesForAddress(new PublicKey(s.treasury), { limit: 15 });
    activity = sigs.map((x) => ({ signature: x.signature, at: x.blockTime ? new Date(x.blockTime * 1000).toISOString() : null, ok: !x.err }));
  } catch {
    activity = [];
  }
  const paid = await query("SELECT id, title, ask_amount, ask_token, ask_to, executed_tx, end_at FROM dao_proposals WHERE status = 'EXECUTED' ORDER BY end_at DESC LIMIT 20");
  const value = {
    address: s.treasury,
    url: s.treasuryUrl || null,
    sol,
    tokens,
    symbol: meta?.symbol ?? 'CANDYBOOK',
    usd: sol * (prices.sol || 0) + tokens * (prices.token || 0),
    activity,
    paid: paid.map((r) => ({ id: r.id, title: r.title, ask: r.ask_amount != null ? { amount: Number(r.ask_amount), token: r.ask_token, to: r.ask_to } : null, tx: r.executed_tx, at: r.end_at })),
  };
  treasuryCache = { at: Date.now(), key: s.treasury, value };
  return value;
}

/** Everything the DAO home shows. */
export async function overview() {
  const s = await daoSettings();
  const c = await daoCollection();
  if (!c) return { ready: false };
  const holders = await currentHolders(c).catch(() => new Map());
  let power = 0;
  let nfts = 0;
  for (const h of holders.values()) {
    power += h.power;
    nfts += h.nfts.length;
  }
  const art =
    Number(c.hidden) && !c.revealed_at
      ? []
      : await query('SELECT name, image_cdn FROM collection_items WHERE collection_id = ? AND image_cdn IS NOT NULL ORDER BY COALESCE(rarity_rank, idx) ASC LIMIT 8', [c.id]).catch(() => []);
  const [[{ passed }], [{ votes }]] = await Promise.all([
    query("SELECT COUNT(*) AS passed FROM dao_proposals WHERE status IN ('ACTIVE', 'EXECUTED') AND end_at <= UTC_TIMESTAMP()"),
    query('SELECT COUNT(*) AS votes FROM dao_votes'),
  ]);
  return {
    ready: true,
    collection: { name: c.name, slug: c.slug, image: c.image_url, supply: Number(c.supply) || 0 },
    art: art.map((a) => ({ name: a.name, image: a.image_cdn })),
    stats: { holders: holders.size, nfts, power, decided: Number(passed), votes: Number(votes) },
    tiers: TIERS,
    quorumPct: s.quorumPct,
    proposeMin: s.proposeMin,
    review: s.review,
    treasury: await treasury().catch(() => null),
  };
}

// ── Discord notices (a new vote opens, a vote closes) ──

let notifyTimer = null;
function notifySoon() {
  clearTimeout(notifyTimer);
  notifyTimer = setTimeout(() => notifyTick().catch(() => {}), 2000);
}

async function post(url, content) {
  await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: content.slice(0, 1900) }) });
}

/** Posts new and closed votes to the DAO Discord webhook (if set). */
export async function notifyTick() {
  const s = await daoSettings();
  const base = daoBaseUrl();
  const opened = await query("SELECT * FROM dao_proposals WHERE status = 'ACTIVE' AND opened_notified = 0 LIMIT 5");
  for (const p of opened) {
    if (s.discord) await post(s.discord, `🗳️ **New vote: ${p.title}**\nOpen until <t:${Math.floor(new Date(p.end_at).getTime() / 1000)}:f>. Holders, cast your vote: ${base}/p/${p.id}`).catch(() => {});
    await query('UPDATE dao_proposals SET opened_notified = 1 WHERE id = ?', [p.id]);
  }
  const ended = await query("SELECT * FROM dao_proposals WHERE status = 'ACTIVE' AND end_at <= UTC_TIMESTAMP() AND ended_notified = 0 LIMIT 5");
  for (const p of ended) {
    const v = await view(p);
    const result =
      v.phase === 'passed' ? `✅ Passed: **${v.tally.options[v.tally.winner].label}**` : v.phase === 'no-quorum' ? '⚪ Not enough votes (quorum not reached)' : '❌ Did not pass';
    if (s.discord) await post(s.discord, `🗳️ **Vote closed: ${p.title}**\n${result}\n${base}/p/${p.id}`).catch(() => {});
    await query('UPDATE dao_proposals SET ended_notified = 1 WHERE id = ?', [p.id]);
  }
}

/** Starts the minute-by-minute notice check (once per server). */
export function ensureDaoWorker() {
  if (globalThis.__cbDaoWorker) return;
  globalThis.__cbDaoWorker = setInterval(() => notifyTick().catch(() => {}), 60_000);
}

/** Where the DAO lives: DAO_URL (https://dao.candybook.fun) or /dao on the main site. */
export function daoBaseUrl() {
  const site = (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000').replace(/\/+$/, '');
  return (process.env.DAO_URL || `${site}/dao`).replace(/\/+$/, '');
}
