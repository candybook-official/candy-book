import { route } from '../../../lib/api';
import { leaderboard, seasonPoints, seasons } from '../../../lib/stats';
import { getRequestUser } from '../../../lib/users';

export const dynamic = 'force-dynamic';

/**
 * GET ?board=collectors|traders|creators&period=week|month|all: the top 50.
 * GET ?board=points&season=<id>: a points season's table (and your place when signed in), plus every season.
 */
export const GET = route(
  async ({ request }) => {
    const sp = new URL(request.url).searchParams;
    if (sp.get('board') === 'points') {
      const user = await getRequestUser(request).catch(() => null);
      return { ...(await seasonPoints(sp.get('season'), { me: user?.wallet_address ?? null })), seasons: await seasons() };
    }
    return leaderboard(sp.get('board') || 'collectors', sp.get('period') || 'week');
  },
  { auth: false, scope: 'leaderboard', max: 120 }
);
