import { route } from '../../../../../lib/api';
import { getOwnedCollection } from '../../../../../lib/collections';
import { listAnnouncements, postAnnouncement } from '../../../../../lib/creator';

export const dynamic = 'force-dynamic';

/** GET: your updates for this collection. */
export const GET = route(
  async ({ user, params }) => {
    const c = await getOwnedCollection(user, params.id);
    return { announcements: await listAnnouncements(c.id, 20) };
  },
  { scope: 'announcements', max: 60 }
);

/** Body: { title, body?, url? }: an update for every holder's bell (and the collection page). */
export const POST = route(
  async ({ request, user, params }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    return postAnnouncement(user, params.id, b);
  },
  { scope: 'announcements-post', max: 10 }
);
