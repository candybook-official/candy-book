import { route } from '../../../../../../lib/api';
import { addComment } from '../../../../../../lib/dao';

export const dynamic = 'force-dynamic';

/** POST { body }: a holder comments on a proposal. */
export const POST = route(
  async ({ request, user, params }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    return addComment(user, params.id, b.body);
  },
  { scope: 'dao-comment', max: 20 }
);
