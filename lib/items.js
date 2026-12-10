import { query } from './db';
import { arweaveGateway } from './irys';

/*
 * Collections without a Candy Machine (compressed, or Core where buyers pick their NFT) have their
 * items handed out by the server: the one the buyer picked, or a random one, as long as it isn't
 * minted yet and isn't held by a mint in progress.
 */

const PENDING_MS = 3 * 60_000;

const FREE = `NOT EXISTS (
  SELECT 1 FROM mints m WHERE m.collection_id = ci.collection_id AND m.item_idx = ci.idx
    AND (m.status = 'CONFIRMED' OR (m.status = 'PENDING' AND m.created_at > ?))
)`;

// Same, but a wallet's own unfinished mints don't block the item (so it can be handed back to them).
const FREE_FOR = `NOT EXISTS (
  SELECT 1 FROM mints m WHERE m.collection_id = ci.collection_id AND m.item_idx = ci.idx
    AND (m.status = 'CONFIRMED' OR (m.status = 'PENDING' AND m.created_at > ? AND m.wallet <> ?))
)`;

/**
 * A free item: the one asked for (idx), or a random one. Null if none is free. With `wallet`, that
 * wallet's own unfinished mints don't block the item (so an item it was handed can be handed back).
 */
export async function pickItem(collectionId, idx = null, wallet = null) {
  const since = new Date(Date.now() - PENDING_MS);
  const one = Number.isInteger(idx) && idx >= 0;
  const free = wallet ? FREE_FOR : FREE;
  const freeArgs = wallet ? [since, wallet] : [since];
  const [row] = await query(
    `SELECT ci.idx, ci.name, ci.meta_id FROM collection_items ci
     WHERE ci.collection_id = ? AND ci.meta_id IS NOT NULL ${one ? 'AND ci.idx = ?' : ''} AND ${free}
     ${one ? '' : 'ORDER BY RAND()'} LIMIT 1`,
    one ? [collectionId, idx, ...freeArgs] : [collectionId, ...freeArgs]
  );
  if (!row) return null;
  return { idx: row.idx, name: row.name, uri: arweaveGateway() + row.meta_id };
}

const STICKY_MS = 30 * 60_000;

/**
 * A random item for this wallet. If the wallet was handed a random item recently and didn't mint it
 * (went back, cancelled, topped up first), it gets the same one again, so pressing Mint over and over
 * can't be used to fish for a rare item. A new one only once that item is gone or 30 minutes passed.
 */
export async function randomItemFor(collectionId, wallet) {
  const [last] = await query(
    `SELECT item_idx FROM mints WHERE collection_id = ? AND wallet = ? AND kind = 'mint' AND item_idx IS NOT NULL
       AND status <> 'CONFIRMED' AND random_pick = 1 AND created_at > ? ORDER BY created_at DESC LIMIT 1`,
    [collectionId, wallet, new Date(Date.now() - STICKY_MS)]
  );
  if (last) {
    const since = new Date(Date.now() - PENDING_MS);
    const [row] = await query(`SELECT ci.idx, ci.name, ci.meta_id FROM collection_items ci WHERE ci.collection_id = ? AND ci.idx = ? AND ci.meta_id IS NOT NULL AND ${FREE_FOR} LIMIT 1`, [
      collectionId,
      last.item_idx,
      since,
      wallet,
    ]);
    if (row) return { idx: row.idx, name: row.name, uri: arweaveGateway() + row.meta_id };
  }
  return pickItem(collectionId);
}

const ITEM_ORDER = {
  idx: 'ci.idx ASC',
  rarity: 'ci.rarity_rank IS NULL, ci.rarity_rank ASC, ci.idx ASC',
  'rarity-desc': 'ci.rarity_rank IS NULL, ci.rarity_rank DESC, ci.idx ASC',
  random: 'RAND()',
};

/** The filter and order for free items: traits as { type: [values] } (needs ranks worked out first). */
async function freeWhere(collectionId, traits, q = null) {
  const { traitWhere } = await import('./market');
  const { nameLike } = await import('./paging.mjs');
  const tw = traitWhere(traits ?? {});
  const like = nameLike(q);
  return {
    where: ['ci.collection_id = ?', 'ci.meta_id IS NOT NULL', FREE, ...tw.where, ...(like ? ['ci.name LIKE ?'] : [])].join(' AND '),
    args: [collectionId, new Date(Date.now() - PENDING_MS), ...tw.args, ...(like ? [like] : [])],
  };
}

/**
 * One page of items still free to mint. opts: { sort: idx | rarity | rarity-desc, traits: { type: [values] } }.
 * Returns { items, total }.
 */
export async function availableItems(collectionId, page, limit, { sort = 'idx', traits = {}, q = null } = {}) {
  const { where, args } = await freeWhere(collectionId, traits, q);
  const order = sort === 'random' ? ITEM_ORDER.idx : (ITEM_ORDER[sort] ?? ITEM_ORDER.idx);
  const [[{ n }], rows] = await Promise.all([
    query(`SELECT COUNT(*) AS n FROM collection_items ci WHERE ${where}`, args),
    query(
      `SELECT ci.idx, ci.name, ci.image_cdn, ci.rarity_rank FROM collection_items ci WHERE ${where}
       ORDER BY ${order} LIMIT ${Number(limit)} OFFSET ${Number((page - 1) * limit)}`,
      args
    ),
  ]);
  return { total: Number(n), items: rows.map((r) => ({ idx: r.idx, name: r.name, image: r.image_cdn, rank: r.rarity_rank ?? null })) };
}

/** Trait values of the items still free to mint, with counts (for the filter dialog). */
export async function freeTraits(collectionId) {
  const since = new Date(Date.now() - PENDING_MS);
  const rows = await query(
    `SELECT it.trait_type, it.value, COUNT(*) AS n FROM collection_items ci
     JOIN item_traits it ON it.collection_id = ci.collection_id AND it.idx = ci.idx
     WHERE ci.collection_id = ? AND ci.meta_id IS NOT NULL AND ${FREE}
     GROUP BY it.trait_type, it.value ORDER BY it.trait_type, n DESC`,
    [collectionId, since]
  );
  const out = {};
  for (const r of rows) (out[r.trait_type] ??= []).push({ value: r.value, count: Number(r.n) });
  return Object.entries(out).map(([trait, values]) => ({ trait, values }));
}

// ── The whole collection (the gallery on the collection page, for every mint mode) ──

const mintedCache = new Map(); // collection address -> { at, map }

/** Minted NFTs of a collection by name (Map name -> asset), from the NFT index, cached for a minute. */
export async function mintedNames(c) {
  if (!c.collection_address) return new Map();
  const hit = mintedCache.get(c.collection_address);
  if (hit && Date.now() - hit.at < 60_000) return hit.map;
  const { mintedByName } = await import('./das');
  const map = await mintedByName(c.collection_address).catch(() => hit?.map ?? null);
  if (!map) return new Map();
  mintedCache.set(c.collection_address, { at: Date.now(), map });
  return map;
}

/**
 * One page of the whole collection. opts: { sort: idx | rarity | rarity-desc, traits, status: all |
 * minted | available, minted: Map(name -> asset) }. Returns { items: [{ idx, name, image, rank, asset }], total }.
 */
export async function collectionItems(collectionId, page, limit, { sort = 'idx', traits = {}, status = 'all', minted = new Map(), q = null } = {}) {
  const { traitWhere } = await import('./market');
  const { nameLike } = await import('./paging.mjs');
  const tw = traitWhere(traits ?? {});
  const like = nameLike(q);
  const where = ['ci.collection_id = ?', 'ci.meta_id IS NOT NULL', ...tw.where, ...(like ? ['ci.name LIKE ?'] : [])];
  const args = [collectionId, ...tw.args, ...(like ? [like] : [])];
  const names = [...minted.keys()];
  if (status === 'minted') {
    if (!names.length) return { items: [], total: 0 };
    where.push(`ci.name IN (${names.map(() => '?').join(', ')})`);
    args.push(...names);
  } else if (status === 'available' && names.length) {
    where.push(`ci.name NOT IN (${names.map(() => '?').join(', ')})`);
    args.push(...names);
  }
  const w = where.join(' AND ');
  const order = ITEM_ORDER[sort] && sort !== 'random' ? ITEM_ORDER[sort] : ITEM_ORDER.idx;
  const [[{ n }], rows] = await Promise.all([
    query(`SELECT COUNT(*) AS n FROM collection_items ci WHERE ${w}`, args),
    query(`SELECT ci.idx, ci.name, ci.image_cdn, ci.rarity_rank FROM collection_items ci WHERE ${w} ORDER BY ${order} LIMIT ${Number(limit)} OFFSET ${Number((page - 1) * limit)}`, args),
  ]);
  return {
    total: Number(n),
    items: rows.map((r) => ({ idx: r.idx, name: r.name, image: r.image_cdn, rank: r.rarity_rank ?? null, asset: minted.get(r.name) ?? null })),
  };
}

/** Trait values across the whole collection, with counts (for the gallery's filter). */
export async function allTraits(collectionId) {
  const rows = await query(
    `SELECT it.trait_type, it.value, COUNT(*) AS n FROM item_traits it WHERE it.collection_id = ?
     GROUP BY it.trait_type, it.value ORDER BY it.trait_type, n DESC`,
    [collectionId]
  );
  const out = {};
  for (const r of rows) (out[r.trait_type] ??= []).push({ value: r.value, count: Number(r.n) });
  return Object.entries(out).map(([trait, values]) => ({ trait, values }));
}

/** Items a mint sweep would take: { count, sort: random | rarity | idx, traits }. Returns { rows: [{ idx }], matches }. */
export async function freePick(collectionId, { count = 1, sort = 'random', traits = {} } = {}, max = 10) {
  const n = Math.min(max, Math.max(1, Math.round(Number(count) || 1)));
  const { where, args } = await freeWhere(collectionId, traits);
  const [rows, [{ n: matches }]] = await Promise.all([
    query(`SELECT ci.idx FROM collection_items ci WHERE ${where} ORDER BY ${ITEM_ORDER[sort] ?? ITEM_ORDER.random} LIMIT ${n}`, args),
    query(`SELECT COUNT(*) AS n FROM collection_items ci WHERE ${where}`, args),
  ]);
  return { rows, matches: Number(matches) };
}

/** True if another confirmed mint already used this item (two buyers raced for the same one). */
export async function itemTaken(collectionId, idx, exceptMintId) {
  const [r] = await query("SELECT 1 AS x FROM mints WHERE collection_id = ? AND item_idx = ? AND status = 'CONFIRMED' AND id <> ? LIMIT 1", [collectionId, idx, exceptMintId]);
  return Boolean(r);
}

/** True when the server hands out items itself (no Candy Machine). */
export const serverPicks = (c) => c.standard === 'compressed' || ((c.standard ?? 'core') === 'core' && c.mint_mode === 'pick');
