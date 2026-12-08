import { route } from '../../../../lib/api';
import { getRequestUser } from '../../../../lib/users';
import { raffleDetail } from '../../../../lib/raffles';

export const dynamic = 'force-dynamic';

/** GET: one raffle, its entrants, winners, fairness proof and (signed in) what the viewer can do. */
export const GET = route(
  async ({ request, params }) => {
    const user = await getRequestUser(request).catch(() => null);
    return raffleDetail(String(params.id ?? ''), user);
  },
  { auth: false }
);
