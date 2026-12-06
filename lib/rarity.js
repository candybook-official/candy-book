import { query } from './db';

/*
 * Rarity ranks. Each item's score is the sum, over every trait type in the collection, of
 * supply / (how many items share its value), counting a missing trait as the value "None", so rare
 * values add a lot and common ones little. Rank 1 is the rarest. Worked out once per collection
 * (its items never change after launch) and saved on collection_items, with one item_traits row per
 * (item, trait) so marketplace listings can be filtered by trait.
 * An unrevealed hidden mint gets no ranks until it is revealed.
 */

const NONE = 'None';
const working = new Map(); // collectionId -> promise, so two requests don't both compute

const hiddenNow = (c) => Boolean(c.hidden) && !c.revealed_at;

function parse(attrs) {
  const list = typeof attrs === 'string' ? JSON.parse(attrs || '[]') : attrs ?? [];
  const out = new Map();
  for (const a of Array.isArray(list) ? list : []) {
    if (a == null || a.trait_type == null) continue;
    const t = String(a.trait_type).slice(0, 64);
    const v = String(a.value ?? '').slice(0, 128);
    if (t && !out.has(t)) out.set(t, v);
  }
  return out;
}

async function compute(c) {
  const rows = await query('SELECT idx, attributes FROM collection_items WHERE collection_id = ? ORDER BY idx', [c.id]);
  if (!rows.length) return;
  const items = rows.map((r) => ({ idx: r.idx, traits: parse(r.attributes) }));
  const types = new Set();
  for (const it of items) for (const t of it.traits.keys()) types.add(t);
  const counts = new Map(); // "type\u0000value" -> n
  for (const it of items) {
    for (const t of types) {
      const k = `${t}\u0000${it.traits.get(t) ?? NONE}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
  }
  const n = items.length;
  for (const it of items) {
    let score = 0;
    for (const t of types) score += n / counts.get(`${t}\u0000${it.traits.get(t) ?? NONE}`);
    it.score = types.size ? score : 0;
  }
  const sorted = [...items].sort((a, b) => b.score - a.score || a.idx - b.idx);
  sorted.forEach((it, i) => {
    it.rank = i + 1;
  });

  await query('DELETE FROM item_traits WHERE collection_id = ?', [c.id]);
  for (let i = 0; i < items.length; i += 500) {
    const chunk = items.slice(i, i + 500);
    const traitRows = chunk.flatMap((it) => [...types].map((t) => [c.id, it.idx, t, it.traits.get(t) ?? NONE]));
    if (traitRows.length) {
      await query(`INSERT INTO item_traits (collection_id, idx, trait_type, value) VALUES ${traitRows.map(() => '(?, ?, ?, ?)').join(', ')}`, traitRows.flat());
    }
    // One UPDATE per chunk via CASE, so 10k items don't mean 10k round trips.
    const ids = chunk.map((it) => it.idx);
    await query(
      `UPDATE collection_items SET
         rarity_score = CASE idx ${chunk.map(() => 'WHEN ? THEN ?').join(' ')} END,
         rarity_rank = CASE idx ${chunk.map(() => 'WHEN ? THEN ?').join(' ')} END
       WHERE collection_id = ? AND idx IN (${ids.map(() => '?').join(', ')})`,
      [...chunk.flatMap((it) => [it.idx, it.score.toFixed(4)]), ...chunk.flatMap((it) => [it.idx, it.rank]), c.id, ...ids]
    );
  }
  await query('UPDATE collections SET rarity_at = UTC_TIMESTAMP() WHERE id = ?', [c.id]);
}

/** Makes sure the collection's ranks exist (no-op once done, or while a hidden mint is unrevealed). */
export async function ensureRarity(c) {
  if (Number(c.external)) return false; // third-party collections: Candybook doesn't have their item list
  if (c.rarity_at || hiddenNow(c)) return Boolean(c.rarity_at);
  if (!working.has(c.id)) {
    working.set(
      c.id,
      compute(c)
        .catch((e) => console.error('[rarity]', c.id, e.message))
        .finally(() => working.delete(c.id))
    );
  }
  await working.get(c.id);
  return true;
}

/** One NFT's rank, by its name within the collection: { rank, of } or null. */
export async function rankOf(c, name) {
  if (!name || hiddenNow(c) || Number(c.external)) return null;
  await ensureRarity(c);
  const [[r], [n]] = await Promise.all([
    query('SELECT rarity_rank FROM collection_items WHERE collection_id = ? AND name = ? LIMIT 1', [c.id, name]),
    query('SELECT COUNT(*) AS n FROM collection_items WHERE collection_id = ?', [c.id]),
  ]);
  return r?.rarity_rank ? { rank: r.rarity_rank, of: Number(n.n) } : null;
}
