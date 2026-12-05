import { route } from '../../../../lib/api';
import { changePrice, MarketError } from '../../../../lib/market';

export const dynamic = 'force-dynamic';

/** Body: { listingId, usd }. New price for one of your listings (no transaction needed). */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    if (typeof b.listingId !== 'string') throw new MarketError('Bad request');
    return changePrice(user, b.listingId.slice(0, 36), b.usd);
  },
  { scope: 'market-price', max: 30 }
);
