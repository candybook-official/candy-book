import { route } from '../../../../../lib/api';
import { CollectionError, getBySlug } from '../../../../../lib/collections';
import { collectionMarket, parseTraitFilter } from '../../../../../lib/market';
import { pageInfo, pageParams } from '../../../../../lib/paging.mjs';
import { isWalletAddress } from '../../../../../lib/solana';

export const dynamic = 'force-dynamic';

/** GET ?page=&limit=&sort=price|price-desc|new|rarity&trait=Type:Value (repeatable)&q=<name>&min=&max=<USD>&me=<wallet> : listings, floor, collection offers, sales, trait counts. */
export const GET = route(
  async ({ request, params }) => {
    const c = await getBySlug(params.slug);
    if (!c || !['LIVE', 'ENDING', 'CLOSED', 'EXTERNAL'].includes(c.status)) throw new CollectionError('Collection not found');
    const { page, limit } = pageParams(request.url, { size: 12 });
    const sp = new URL(request.url).searchParams;
    const me = sp.get('me');
    const market = await collectionMarket(c, {
      page,
      limit,
      sort: sp.get('sort') || 'price',
      me: isWalletAddress(me) ? me : null,
      traits: parseTraitFilter(sp.getAll('trait')),
      q: sp.get('q'),
      minUsd: sp.get('min'),
      maxUsd: sp.get('max'),
    });
    return { ...market, ...pageInfo(market.matched, page, limit) };
  },
  { auth: false, scope: 'market', max: 240 }
);
