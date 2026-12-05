import { route } from '../../../../../../lib/api';
import { CollectionError, submitLaunchPayment } from '../../../../../../lib/collections';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/** Body: { id, signed }. Sends the signed launch payment; the launch then runs in the background. */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    if (!b.id || typeof b.signed !== 'string' || b.signed.length > 4000) throw new CollectionError('Bad request');
    return { ok: true, signature: await submitLaunchPayment(user, String(b.id), b.signed) };
  },
  { scope: 'pay', max: 15 }
);
