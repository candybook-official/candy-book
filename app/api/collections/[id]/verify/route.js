import { route } from '../../../../../lib/api';
import { CollectionError } from '../../../../../lib/collections';
import { checkVerify, startVerify } from '../../../../../lib/verify-x';

export const dynamic = 'force-dynamic';

/** Body: { action: 'start' } for a code to post on X, or { action: 'check', url } with the post's link. */
export const POST = route(
  async ({ request, user, params }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    if (b.action === 'start') return { collection: await startVerify(user, params.id) };
    if (b.action === 'check') return { collection: await checkVerify(user, params.id, typeof b.url === 'string' ? b.url.slice(0, 300) : '') };
    throw new CollectionError('Bad request');
  },
  { scope: 'collections-verify', max: 10 }
);
