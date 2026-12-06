import { route } from '../../../lib/api';
import { walletNfts } from '../../../lib/nfts';
import { MintError } from '../../../lib/mint';
import { isAddress } from '../../../lib/collection-rules.mjs';

export const dynamic = 'force-dynamic';

/**
 * NFTs the signed-in wallet holds: ?collection=<address> for one collection, otherwise every NFT from a
 * verified collection (Candybook launches and third-party collections, which can be listed too).
 */
export const GET = route(
  async ({ request, user }) => {
    const wallet = user.wallet_address;
    if (!wallet) throw new MintError('Sign in with a Solana wallet first');
    const one = new URL(request.url).searchParams.get('collection');
    const only = one && isAddress(one) ? one : null;
    return { wallet, nfts: await walletNfts(wallet, only, { all: !only }) };
  },
  { scope: 'my-nfts', max: 30 }
);
