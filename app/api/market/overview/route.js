import { route } from '../../../../lib/api';
import { marketOverview } from '../../../../lib/market';
import { pageInfo, pageParams } from '../../../../lib/paging.mjs';
import { isWalletAddress } from '../../../../lib/solana';

export const dynamic = 'force-dynamic';

/** GET ?page=&limit=&sort=volume|floor|listed|new&q=&me=<wallet> : the marketplace page. */
export const GET = route(
  async ({ request }) => {
    const { page, limit } = pageParams(request.url, { size: 20 });
    const sp = new URL(request.url).searchParams;
    const me = sp.get('me');
    const data = await marketOverview({ page, limit, sort: sp.get('sort') || 'volume', q: sp.get('q') || '', me: isWalletAddress(me) ? me : null });
    return { ...data, ...pageInfo(data.total, page, limit) };
  },
  { auth: false }
);
