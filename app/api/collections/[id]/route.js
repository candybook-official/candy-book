import { route } from '../../../../lib/api';
import { cancelCollection, getOwnedCollection, ownerViewFull, updateCollection } from '../../../../lib/collections';
import { getPreviewItems } from '../../../../lib/analytics';

export const dynamic = 'force-dynamic';

/** One of the creator's collections, with setup progress, phases, payouts and a preview. */
export const GET = route(
  async ({ user, params }) => {
    const c = await getOwnedCollection(user, params.id);
    return { collection: await ownerViewFull(c), preview: await getPreviewItems({ ...c, status: 'READY' }, 12) };
  },
  { scope: 'collection-poll', max: 120 }
);

/** Edit details (only before the launch is paid). */
export const PATCH = route(async ({ request, user, params }) => ({
  collection: await updateCollection(user, params.id, (await request.json().catch(() => null)) ?? {}),
}));

/** Cancel a collection that hasn't been paid for: deletes it and everything uploaded for it. */
export const DELETE = route(async ({ user, params }) => cancelCollection(user, params.id), { scope: 'collection-cancel', max: 10 });
