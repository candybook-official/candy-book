import { route } from '../../../lib/api';
import { upcomingMints } from '../../../lib/alerts';
import { getRequestUser } from '../../../lib/users';
import { pageInfo, pageParams } from '../../../lib/paging.mjs';

export const dynamic = 'force-dynamic';

/** GET ?page=&limit=: launched collections whose mint hasn't started yet, soonest first (with your reminders when signed in). */
export const GET = route(
  async ({ request }) => {
    const user = await getRequestUser(request).catch(() => null);
    const { page, limit } = pageParams(request.url, { size: 24 });
    const { total, items } = await upcomingMints(user, { page, limit });
    return { items, ...pageInfo(total, page, limit) };
  },
  { auth: false, scope: 'upcoming', max: 120 }
);
