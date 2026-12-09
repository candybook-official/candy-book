import { query } from './db';
import { nftByAddress } from './nfts';

/*
 * What the "you got it!" candy celebration shows after a buy or mint: the NFT's name and picture.
 * Read from our own tables first (they're there the moment the buy lands); the NFT index is only asked
 * when we don't have it, and only briefly. Never throws: a purchase that went through is never turned
 * into an error because its picture couldn't be found.
 */

const LOOKUP_MS = 4000;

const withTimeout = (p, ms) => Promise.race([p, new Promise((resolve) => setTimeout(() => resolve(null), ms))]);

const clean = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

/**
 * `hint`: { name?, image?, itemIdx? } already known by the caller (the listing, the pool row, the mint's item).
 * Returns { asset, name, image, collectionName, slug, mystery } or null.
 */
export async function nftCard(collectionId, asset, hint = {}) {
  try {
    const [c] = collectionId
      ? await query('SELECT name, slug, image_url, hidden, hidden_image_url, revealed_at FROM collections WHERE id = ?', [collectionId])
      : [];
    const base = { asset: asset || null, collectionName: c?.name ?? '', slug: c?.slug ?? null, mystery: false };

    // A hidden mint that hasn't been revealed yet: show the mystery art, never the real one.
    if (c && Number(c.hidden) && !c.revealed_at) {
      return { ...base, name: `Mystery ${c.name}`, image: c.hidden_image_url || c.image_url || null, mystery: true };
    }

    let name = clean(hint.name, 120);
    let image = clean(hint.image, 500);

    if ((!name || !image) && Number.isInteger(hint.itemIdx) && collectionId) {
      const [it] = await query('SELECT name, image_cdn FROM collection_items WHERE collection_id = ? AND idx = ?', [collectionId, hint.itemIdx]);
      name = name || clean(it?.name, 120);
      image = image || clean(it?.image_cdn, 500);
    }

    if ((!name || !image) && asset) {
      const n = await withTimeout(nftByAddress(asset).catch(() => null), LOOKUP_MS);
      name = name || clean(n?.name, 120);
      image = image || clean(n?.image, 500);
    }

    return { ...base, name: name || c?.name || 'Your new NFT', image: image || c?.image_url || null };
  } catch {
    return asset ? { asset, name: 'Your new NFT', image: null, collectionName: '', slug: null, mystery: false } : null;
  }
}
