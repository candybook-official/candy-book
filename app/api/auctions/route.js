import { route } from '../../../lib/api';
import { liveAuctions } from '../../../lib/auctions';
import { pageParams } from '../../../lib/paging.mjs';
import { isWalletAddress } from '../../../lib/solana';

export const dynamic = 'force-dynamic';

/** GET ?c=<collection id>&page=&limit=&me=<wallet> : live auctions (one collection, or all), ending soonest first. */
export const GET = route(
  async ({ request }) => {
    const { page, limit } = pageParams(request.url, { size: 12 });
    const sp = new URL(request.url).searchParams;
    const me = sp.get('me');
    const c = sp.get('c');
    return liveAuctions({ collectionId: c ? c.slice(0, 36) : null, page, limit, me: isWalletAddress(me) ? me : null });
  },
  { auth: false }
);
