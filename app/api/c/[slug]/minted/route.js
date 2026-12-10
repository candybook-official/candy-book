import { route } from '../../../../../lib/api';
import { CollectionError, getBySlug } from '../../../../../lib/collections';
import { recentMints } from '../../../../../lib/recent-mints';
import { pageInfo, pageParams } from '../../../../../lib/paging.mjs';

export const dynamic = 'force-dynamic';

/** GET ?page=&limit=&q=<name or wallet> : the collection's mints, newest first (who minted what, and when). */
export const GET = route(
  async ({ request, params }) => {
    const c = await getBySlug(params.slug);
    if (!c || !['LIVE', 'ENDING', 'CLOSED'].includes(c.status) || c.external) throw new CollectionError('Collection not found');
    const { page, limit } = pageParams(request.url, { size: 24 });
    const { items, total } = await recentMints(c, { page, limit, q: new URL(request.url).searchParams.get('q') });
    return { items, ...pageInfo(total, page, limit) };
  },
  { auth: false, scope: 'minted', max: 120 }
);
