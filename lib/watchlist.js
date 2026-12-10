import { query } from './db';
import { CollectionError, loadPhases, phaseState } from './collections';

/*
 * Watchlist: collections a user starred, with what's worth checking at a glance: the floor, how many are
 * listed, how many were listed in the last day, the newest listings, and the mint price while it mints.
 */

const MAX_WATCHED = 200;
const SHOWN = ['LIVE', 'ENDING', 'CLOSED', 'EXTERNAL'];

async function watchable(collectionId) {
  const [c] = await query(`SELECT id FROM collections WHERE id = ? AND status IN (${SHOWN.map(() => '?').join(', ')})`, [String(collectionId ?? '').slice(0, 36), ...SHOWN]);
  if (!c) throw new CollectionError('Collection not found');
  return c.id;
}

/** Is this collection on the user's watchlist? */
export async function isWatched(user, collectionId) {
  const [r] = await query('SELECT 1 FROM watchlist WHERE user_id = ? AND collection_id = ?', [user.id, String(collectionId ?? '').slice(0, 36)]);
  return { watched: Boolean(r) };
}

/** Star (watch = true) or unstar a collection. Returns { watched }. */
export async function setWatched(user, collectionId, watch) {
  const id = await watchable(collectionId);
  if (watch) {
    const [{ n }] = await query('SELECT COUNT(*) AS n FROM watchlist WHERE user_id = ?', [user.id]);
    if (Number(n) >= MAX_WATCHED) throw new CollectionError(`Your watchlist is full (${MAX_WATCHED}). Remove one first.`);
    await query('INSERT IGNORE INTO watchlist (user_id, collection_id) VALUES (?, ?)', [user.id, id]);
  } else {
    await query('DELETE FROM watchlist WHERE user_id = ? AND collection_id = ?', [user.id, id]);
  }
  return { watched: Boolean(watch) };
}

/** One page of the watchlist with each collection's numbers: { total, items }. */
export async function watchlistPage(user, { page = 1, limit = 12 } = {}) {
  const [[{ n }], rows] = await Promise.all([
    query(
      `SELECT COUNT(*) AS n FROM watchlist w JOIN collections c ON c.id = w.collection_id WHERE w.user_id = ? AND c.status IN (${SHOWN.map(() => '?').join(', ')})`,
      [user.id, ...SHOWN]
    ),
    query(
      `SELECT c.*, w.created_at AS watched_at FROM watchlist w JOIN collections c ON c.id = w.collection_id
       WHERE w.user_id = ? AND c.status IN (${SHOWN.map(() => '?').join(', ')})
       ORDER BY w.created_at DESC LIMIT ${Number(limit)} OFFSET ${Number((page - 1) * limit)}`,
      [user.id, ...SHOWN]
    ),
  ]);
  if (!rows.length) return { total: Number(n), items: [] };
  const ids = rows.map((c) => c.id);
  const marks = ids.map(() => '?').join(', ');
  const [stats, phases] = await Promise.all([
    query(
      `SELECT collection_id, MIN(usd_cents) AS floor, COUNT(*) AS listed, SUM(created_at > UTC_TIMESTAMP() - INTERVAL 1 DAY) AS fresh
       FROM market_listings WHERE status = 'ACTIVE' AND collection_id IN (${marks}) GROUP BY collection_id`,
      ids
    ),
    loadPhases(ids),
  ]);
  const byId = new Map(stats.map((s) => [s.collection_id, s]));
  const { curveNextCents } = await import('./pool');
  const items = [];
  for (const c of rows) {
    const s = byId.get(c.id);
    const live = (phases.get(c.id) ?? []).filter((p) => phaseState(p) === 'live');
    const minting = c.status === 'LIVE' && !Number(c.suspended) && Number(c.minted) < Number(c.supply) && live.length > 0;
    let mintUsd = null;
    if (minting) mintUsd = c.pricing === 'curve' ? (await curveNextCents(c).catch(() => null)) / 100 : Math.min(...live.map((p) => Number(p.price_cents))) / 100;
    const newest = await query(
      `SELECT id, asset, name, image, usd_cents FROM market_listings WHERE collection_id = ? AND status = 'ACTIVE' ORDER BY created_at DESC LIMIT 4`,
      [c.id]
    );
    items.push({
      id: c.id,
      slug: c.slug,
      name: c.name,
      image: c.image_url,
      verified: Boolean(c.verified),
      external: Boolean(Number(c.external)),
      status: c.status,
      suspended: Boolean(c.suspended),
      supply: Number(c.supply) || null,
      minted: Number(c.minted) || 0,
      floorUsd: s?.floor != null ? Number(s.floor) / 100 : null,
      listed: Number(s?.listed ?? 0),
      newToday: Number(s?.fresh ?? 0),
      minting,
      mintUsd: mintUsd != null && Number.isFinite(mintUsd) ? mintUsd : null,
      newest: newest.map((l) => ({ id: l.id, asset: l.asset, name: l.name, image: l.image, usd: Number(l.usd_cents) / 100 })),
      watchedAt: c.watched_at,
    });
  }
  return { total: Number(n), items };
}
