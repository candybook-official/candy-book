import { route } from '../../../../lib/api';
import { marketFeed } from '../../../../lib/market';
import { pageParams } from '../../../../lib/paging.mjs';
import { isWalletAddress } from '../../../../lib/solana';

export const dynamic = 'force-dynamic';

/** GET ?kind=listings|pool|offers&page=&limit=&me=<wallet> : one page of a marketplace block. */
export const GET = route(
  async ({ request }) => {
    const { page, limit } = pageParams(request.url, { size: 12 });
    const sp = new URL(request.url).searchParams;
    const me = sp.get('me');
    return marketFeed(sp.get('kind') || 'listings', { page, limit, me: isWalletAddress(me) ? me : null });
  },
  { auth: false }
);
