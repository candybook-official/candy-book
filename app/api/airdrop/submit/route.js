import { route } from '../../../../lib/api';
import { CollectionError } from '../../../../lib/collections';
import { submitAirdrop } from '../../../../lib/airdrops';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/** Body: { id, signed }. Sends the creator's airdrop payment; the NFTs are then sent in the background. */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    if (!b.id || typeof b.signed !== 'string' || b.signed.length > 4000) throw new CollectionError('Bad request');
    return { ok: true, signature: await submitAirdrop(user, String(b.id), b.signed) };
  },
  { scope: 'airdrop', max: 10 }
);
