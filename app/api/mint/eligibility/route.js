import { route } from '../../../../lib/api';
import { eligibilityFor, MintError } from '../../../../lib/mint';

export const dynamic = 'force-dynamic';

/** ?collectionId= — which phases the signed-in wallet can mint in right now. */
export const GET = route(
  async ({ request, user }) => {
    const id = new URL(request.url).searchParams.get('collectionId');
    if (!id) throw new MintError('Bad request');
    return { phases: await eligibilityFor(user, id.slice(0, 36)) };
  },
  { scope: 'eligibility', max: 30 }
);
