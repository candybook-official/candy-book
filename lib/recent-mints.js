import { query } from './db';
import { mintedNames } from './items';

/*
 * "Recently minted" on a collection page: the newest mints first, with the NFT, who minted it and when.
 * Names and pictures come from the collection's items (by the item the mint used, or by name from the
 * NFT index for Candy Machine mints). Before a hidden collection is revealed, every NFT shows the
 * hidden image, so nothing about the real art leaks.
 */

const MAX_ROWS = 20_000;

/** One page: { items: [{ asset, name, image, wallet, at }], total }. `q` matches the name or the minter's wallet. */
// The mint list per collection, kept for a few seconds: every visitor's page (and each search) shares it.
const CACHE_MS = 10_000;
const cache = (globalThis.__cbRecentMints ??= new Map());

async function mintRows(collectionId) {
  const hit = cache.get(collectionId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.rows;
  const rows = await query(
    `SELECT m.asset, m.wallet, m.confirmed_at, ci.name, ci.image_cdn
     FROM mints m LEFT JOIN collection_items ci ON ci.collection_id = m.collection_id AND ci.idx = m.item_idx
     WHERE m.collection_id = ? AND m.status = 'CONFIRMED' AND m.kind = 'mint' AND m.asset IS NOT NULL AND m.asset <> ''
     ORDER BY m.confirmed_at DESC, m.created_at DESC LIMIT ${MAX_ROWS}`,
    [collectionId]
  );
  if (cache.size > 500) cache.clear();
  cache.set(collectionId, { at: Date.now(), rows });
  return rows;
}

export async function recentMints(c, { page = 1, limit = 24, q = null } = {}) {
  const rows = await mintRows(c.id);
  const hidden = Boolean(Number(c.hidden)) && !c.revealed_at;
  let list = rows.map((r) => ({ asset: r.asset, wallet: r.wallet, at: r.confirmed_at, name: hidden ? null : r.name, image: hidden ? null : r.image_cdn }));

  if (!hidden && list.some((r) => !r.name)) {
    // Candy Machine mints don't record their item: find the name from the NFT index.
    const byAsset = new Map([...(await mintedNames(c))].map(([name, asset]) => [asset, name]));
    for (const r of list) if (!r.name) r.name = byAsset.get(r.asset) ?? null;
  }

  const t = String(q ?? '').trim().slice(0, 64).toLowerCase();
  if (t) list = list.filter((r) => (r.name ?? '').toLowerCase().includes(t) || r.wallet.toLowerCase().startsWith(t));

  const total = list.length;
  const pageRows = list.slice((page - 1) * limit, page * limit);
  if (!hidden) {
    // Pictures for the ones named from the NFT index.
    const need = [...new Set(pageRows.filter((r) => r.name && !r.image).map((r) => r.name))];
    if (need.length) {
      const imgs = await query(`SELECT name, image_cdn FROM collection_items WHERE collection_id = ? AND name IN (${need.map(() => '?').join(', ')})`, [c.id, ...need]);
      const byName = new Map(imgs.map((i) => [i.name, i.image_cdn]));
      for (const r of pageRows) if (r.name && !r.image) r.image = byName.get(r.name) ?? null;
    }
  }
  return {
    total,
    items: pageRows.map((r) => ({
      asset: r.asset,
      name: r.name || (hidden ? `${c.name}` : null),
      image: hidden ? c.hidden_image_url || c.image_url || null : r.image,
      hidden,
      wallet: r.wallet,
      at: r.at,
    })),
  };
}
