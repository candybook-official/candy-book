import { route } from '../../../lib/api';
import { isWatched, setWatched, watchlistPage } from '../../../lib/watchlist';
import { pageInfo, pageParams } from '../../../lib/paging.mjs';

export const dynamic = 'force-dynamic';

/** GET ?c=<collection id>: { watched } for one collection. GET ?page=&limit=: your watchlist with each collection's numbers. */
export const GET = route(
  async ({ request, user }) => {
    const c = new URL(request.url).searchParams.get('c');
    if (c) return isWatched(user, c);
    const { page, limit } = pageParams(request.url, { size: 12, max: 24 });
    const { total, items } = await watchlistPage(user, { page, limit });
    return { items, ...pageInfo(total, page, limit) };
  },
  { scope: 'watchlist', max: 120 }
);

/** Body: { collectionId, watch }: star or unstar a collection. */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    return setWatched(user, b.collectionId, Boolean(b.watch));
  },
  { scope: 'watchlist-set', max: 60 }
);
