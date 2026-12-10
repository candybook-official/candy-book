import { route } from '../../../lib/api';
import { listNotifications, markRead } from '../../../lib/notifications';

export const dynamic = 'force-dynamic';

/** GET: your newest notifications and how many are unread. */
export const GET = route(async ({ user }) => listNotifications(user), { scope: 'notifications', max: 120 });

/** Body: { ids } marks those read; {} (no ids) marks all read. Returns the list again. */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    return markRead(user, Array.isArray(b.ids) ? b.ids : null);
  },
  { scope: 'notifications-read', max: 60 }
);
