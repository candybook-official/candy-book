import { route } from '../../../../lib/api';
import { MarketError, submitTrade } from '../../../../lib/market';

export const dynamic = 'force-dynamic';

/** Body: { id, signed } (base64). Sends a signed marketplace transaction and updates listings / offers. */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    if (typeof b.id !== 'string' || typeof b.signed !== 'string') throw new MarketError('Bad request');
    return submitTrade(user, b.id.slice(0, 36), b.signed, { card: true });
  },
  { scope: 'market-submit', max: 200 }
);
