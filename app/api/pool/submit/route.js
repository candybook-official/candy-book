import { route } from '../../../../lib/api';
import { PoolError, submitTrade } from '../../../../lib/pool';

export const dynamic = 'force-dynamic';

/** Body: { id, signed } (base64). Sends a signed pool trade and updates the pool. */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    if (typeof b.id !== 'string' || typeof b.signed !== 'string') throw new PoolError('Bad request');
    return submitTrade(user, b.id.slice(0, 36), b.signed, { card: true });
  },
  { scope: 'pool-submit', max: 200 }
);
