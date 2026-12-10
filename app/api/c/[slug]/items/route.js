import { route } from '../../../../../lib/api';
import { CollectionError, getBySlug } from '../../../../../lib/collections';
import { allTraits, availableItems, collectionItems, freeTraits, mintedNames } from '../../../../../lib/items';
import { parseTraitFilter } from '../../../../../lib/market';
import { ensureRarity } from '../../../../../lib/rarity';
import { pageInfo, pageParams } from '../../../../../lib/paging.mjs';

export const dynamic = 'force-dynamic';

const SHOWN = ['LIVE', 'ENDING', 'CLOSED'];

/**
 * GET ?page=&limit=&sort=idx|rarity|rarity-desc&trait=Type:Value (repeatable)&q=<name search>
 *
 * Default: NFTs still free to mint, for collections where buyers pick (up to 100 a page), plus the trait
 * values left (for the filter).
 *
 * ?all=1: the whole collection, for any mint mode (random ones too), with &status=all|minted|available.
 * Each item has `asset` once it's minted (from the NFT index), plus { minted } overall. Not while the
 * art is hidden.
 */
export const GET = route(
  async ({ request, params }) => {
    const c = await getBySlug(params.slug);
    const sp = new URL(request.url).searchParams;
    const { page, limit } = pageParams(request.url, { size: 24 });
    const sort = sp.get('sort') || 'idx';

    if (sp.get('all') === '1') {
      if (!c || !SHOWN.includes(c.status) || c.external) throw new CollectionError('Collection not found');
      if (c.hidden && !c.revealed_at) throw new CollectionError('The art is hidden until the creator reveals it');
      const ranked = await ensureRarity(c).catch(() => false);
      const status = ['minted', 'available'].includes(sp.get('status')) ? sp.get('status') : 'all';
      const minted = await mintedNames(c);
      const [{ items, total }, traits] = await Promise.all([
        collectionItems(c.id, page, limit, { sort, status, minted, q: sp.get('q'), traits: ranked ? parseTraitFilter(sp.getAll('trait')) : {} }),
        ranked ? allTraits(c.id).catch(() => []) : [],
      ]);
      return { items, traits, rarity: Boolean(ranked), minted: minted.size, ...pageInfo(total, page, limit) };
    }

    if (!c || c.status !== 'LIVE') throw new CollectionError('Collection not found');
    if (c.mint_mode !== 'pick') throw new CollectionError('This collection mints a random NFT');
    const ranked = await ensureRarity(c).catch(() => false);
    const [{ items, total }, traits] = await Promise.all([
      availableItems(c.id, page, limit, { sort, q: sp.get('q'), traits: ranked ? parseTraitFilter(sp.getAll('trait')) : {} }),
      ranked ? freeTraits(c.id).catch(() => []) : [],
    ]);
    return { items, traits, rarity: Boolean(ranked), ...pageInfo(total, page, limit) };
  },
  { auth: false, scope: 'items', max: 240 }
);
