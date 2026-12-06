import { route } from '../../../../../../lib/api';
import { CollectionError, getBySlug } from '../../../../../../lib/collections';
import { marketHistory } from '../../../../../../lib/market';

export const dynamic = 'force-dynamic';

/** GET : the last 30 days of marketplace volume, sales and floor, one row per day. */
export const GET = route(
  async ({ params }) => {
    const c = await getBySlug(params.slug);
    if (!c || !['LIVE', 'ENDING', 'CLOSED', 'EXTERNAL'].includes(c.status)) throw new CollectionError('Collection not found');
    return { days: await marketHistory(c) };
  },
  { auth: false }
);
