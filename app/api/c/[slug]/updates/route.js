import { route } from '../../../../../lib/api';
import { CollectionError, getBySlug } from '../../../../../lib/collections';
import { listAnnouncements } from '../../../../../lib/creator';

export const dynamic = 'force-dynamic';

/** GET: the creator's latest updates for a collection page. */
export const GET = route(
  async ({ params }) => {
    const c = await getBySlug(params.slug);
    if (!c || !['LIVE', 'ENDING', 'CLOSED', 'EXTERNAL'].includes(c.status)) throw new CollectionError('Collection not found');
    return { announcements: await listAnnouncements(c.id, 5) };
  },
  { auth: false, scope: 'updates', max: 120 }
);
