import { route } from '../../../../../lib/api';
import { CollectionError, getBySlug } from '../../../../../lib/collections';
import { floorPlan } from '../../../../../lib/floor';
import { getRequestUser } from '../../../../../lib/users';

export const dynamic = 'force-dynamic';

/**
 * GET ?count=N : the cheapest way to buy N right now (holder listings, the pool, the mint), for the
 * "Buy floor" dialog. Works signed out (the mint part then assumes the public phase).
 */
export const GET = route(
  async ({ request, params }) => {
    const c = await getBySlug(params.slug);
    if (!c || !['LIVE', 'ENDING', 'CLOSED', 'EXTERNAL'].includes(c.status)) throw new CollectionError('Collection not found');
    const user = await getRequestUser(request).catch(() => null);
    return floorPlan(user, c, new URL(request.url).searchParams.get('count'));
  },
  { auth: false, scope: 'floor', max: 40 }
);
