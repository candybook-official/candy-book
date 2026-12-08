import { route } from '../../../../lib/api';
import { RaffleError, submitRaffleTx } from '../../../../lib/raffles';

export const dynamic = 'force-dynamic';

/** Body: { id, signed } (base64). Sends a signed raffle transaction. */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    if (typeof b.id !== 'string' || typeof b.signed !== 'string') throw new RaffleError('Bad request');
    return submitRaffleTx(user, b.id.slice(0, 36), b.signed);
  },
  { scope: 'raffle-submit', max: 30 }
);
