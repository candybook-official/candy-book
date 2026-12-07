import { route } from '../../../../../lib/api';
import { getRequestUser } from '../../../../../lib/users';
import { isAdmin } from '../../../../../lib/admin';
import { getProposal } from '../../../../../lib/dao';

export const dynamic = 'force-dynamic';

/** GET: one proposal with results, signed votes, comments and (signed in) your voting power for it. */
export const GET = route(
  async ({ request, params }) => {
    const user = await getRequestUser(request).catch(() => null);
    return getProposal(params.id, { wallet: user?.wallet_address ?? null, admin: isAdmin(user) });
  },
  { auth: false }
);
