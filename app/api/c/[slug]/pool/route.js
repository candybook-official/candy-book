import { route } from '../../../../../lib/api';
import { CollectionError, getBySlug } from '../../../../../lib/collections';
import { parseTraitFilter } from '../../../../../lib/market';
import { poolItems, poolState, poolTraits } from '../../../../../lib/pool';
import { ensureRarity } from '../../../../../lib/rarity';
import { pageInfo, pageParams } from '../../../../../lib/paging.mjs';

export const dynamic = 'force-dynamic';

/**
 * GET ?page=&limit=&sort=new|old|rarity&trait=Type:Value (repeatable)&q=<name search> : the pool's prices, one page of
 * the NFTs it is selling (filtered and sorted as asked), and their trait values (for filters and sweeping).
 */
export const GET = route(
  async ({ request, params }) => {
    const c = await getBySlug(params.slug);
    if (!c || !['LIVE', 'ENDING', 'CLOSED'].includes(c.status) || c.pricing !== 'curve') throw new CollectionError('No pool for this collection');
    const { page, limit } = pageParams(request.url, { size: 12 });
    const sp = new URL(request.url).searchParams;
    const ranked = await ensureRarity(c).catch(() => false);
    const traits = ranked ? parseTraitFilter(sp.getAll('trait')) : {};
    const [state, { items, total, all }, facets] = await Promise.all([
      poolState(c),
      poolItems(c.id, page, limit, { sort: sp.get('sort') || 'new', traits, q: sp.get('q') }),
      ranked ? poolTraits(c.id).catch(() => []) : [],
    ]);
    return { pool: state, items, all, traits: facets, rarity: Boolean(ranked), ...pageInfo(total, page, limit) };
  },
  { auth: false, scope: 'pool', max: 240 }
);
