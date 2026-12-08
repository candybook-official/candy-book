import { route } from '../../../../lib/api';
import { DiscordError, submitPayment } from '../../../../lib/discord';

export const dynamic = 'force-dynamic';

/** Body: { id, signed }: sends a signed Discord bot payment. */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    if (typeof b.id !== 'string' || typeof b.signed !== 'string') throw new DiscordError('Bad request');
    return submitPayment(user, b.id.slice(0, 36), b.signed);
  },
  { scope: 'discord-submit', max: 20 }
);
