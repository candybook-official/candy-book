'use client';

/*
 * Starts the candy celebration (see CandyCelebration.js) with the NFTs someone just got.
 * `nfts`: [{ asset, name, image, collectionName, slug, mystery }] — anything without a name or picture is skipped.
 */
export const CELEBRATE_EVENT = 'cb:celebrate';

export function celebrate(nfts) {
  if (typeof window === 'undefined') return;
  const list = (Array.isArray(nfts) ? nfts : [nfts]).filter((n) => n && (n.name || n.image));
  if (!list.length) return;
  window.dispatchEvent(new CustomEvent(CELEBRATE_EVENT, { detail: list }));
}
