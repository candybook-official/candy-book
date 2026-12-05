import { route } from '../../../../../lib/api';
import { CollectionError, getBySlug } from '../../../../../lib/collections';
import { availableItems, freeTraits } from '../../../../../lib/items';
import { parseTraitFilter } from '../../../../../lib/market';
import { ensureRarity } from '../../../../../lib/rarity';
import { pageInfo, pageParams } from '../../../../../lib/paging.mjs';

export const dynamic = 'force-dynamic';

/**
 * GET ?page=&limit=&sort=idx|rarity|rarity-desc&trait=Type:Value (repeatable) : NFTs still free to mint,
 * for collections where buyers pick (up to 100 a page), plus the trait values left (for the filter).
 */
export const GET = route(
  async ({ request, params }) => {
    const c = await getBySlug(params.slug);
    if (!c || c.status !== 'LIVE') throw new CollectionError('Collection not found');
    if (c.mint_mode !== 'pick') throw new CollectionError('This collection mints a random NFT');
    const { page, limit } = pageParams(request.url, { size: 24 });
    const sp = new URL(request.url).searchParams;
    const ranked = await ensureRarity(c).catch(() => false);
    const [{ items, total }, traits] = await Promise.all([
      availableItems(c.id, page, limit, { sort: sp.get('sort') || 'idx', traits: ranked ? parseTraitFilter(sp.getAll('trait')) : {} }),
      ranked ? freeTraits(c.id).catch(() => []) : [],
    ]);
    return { items, traits, rarity: Boolean(ranked), ...pageInfo(total, page, limit) };
  },
  { auth: false }
);
