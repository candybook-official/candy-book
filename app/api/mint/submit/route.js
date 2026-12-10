import { route } from '../../../../lib/api';
import { submitMint, MintError } from '../../../../lib/mint';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/** Body: { id, signed }. Sends the signed mint and waits for confirmation. */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    if (!b.id || typeof b.signed !== 'string' || b.signed.length > 4000) throw new MintError('Bad request');
    return { ok: true, ...(await submitMint(user, String(b.id), b.signed, { card: true })) };
  },
  { scope: 'mint-submit', max: 200 }
);
