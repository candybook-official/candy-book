import { route } from '../../../../../../lib/api';
import { castVote, voteRequest } from '../../../../../../lib/dao';

export const dynamic = 'force-dynamic';

/** GET ?choice=n: the exact message to sign for that vote. */
export const GET = route(async ({ request, user, params }) => voteRequest(user, params.id, new URL(request.url).searchParams.get('choice')), {
  scope: 'dao-vote',
  max: 60,
});

/** POST { choice, message, signature (base58) }: casts (or changes) your vote. */
export const POST = route(
  async ({ request, user, params }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    return castVote(user, params.id, b);
  },
  { scope: 'dao-vote', max: 60 }
);
