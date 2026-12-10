import { route } from '../../../../lib/api';
import { releaseHolds } from '../../../../lib/holds';

export const dynamic = 'force-dynamic';

/** Body: { ids }. Hands back what these prepared (and never signed) transactions held. */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    return releaseHolds(user, b.ids);
  },
  { scope: 'holds-release', max: 60 }
);
