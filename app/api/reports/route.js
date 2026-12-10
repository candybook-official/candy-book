import { route } from '../../../lib/api';
import { reportCollection } from '../../../lib/alerts';

export const dynamic = 'force-dynamic';

/** Body: { collectionId, reason: copy | scam | stolen | offensive | other, details? }. One report per person per collection. */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    return reportCollection(user, b);
  },
  { scope: 'reports', max: 10 }
);
