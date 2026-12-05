import { route } from '../../../../../lib/api';
import { nftMarket } from '../../../../../lib/market';
import { isWalletAddress } from '../../../../../lib/solana';

export const dynamic = 'force-dynamic';

/** GET ?me=<wallet> : one NFT's listing, offers, sales and pool price (`me` only marks your own rows). */
export const GET = route(
  async ({ request, params }) => {
    const me = new URL(request.url).searchParams.get('me');
    return nftMarket(params.asset, isWalletAddress(me) ? me : null);
  },
  { auth: false }
);
