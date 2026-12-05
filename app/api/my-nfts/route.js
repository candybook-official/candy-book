import { route } from '../../../lib/api';
import { walletNfts } from '../../../lib/nfts';
import { MintError } from '../../../lib/mint';
import { isAddress } from '../../../lib/collection-rules.mjs';

export const dynamic = 'force-dynamic';

/** Candybook NFTs the signed-in wallet holds (?collection=<address> for one collection). Read from the chain. */
export const GET = route(
  async ({ request, user }) => {
    const wallet = user.wallet_address;
    if (!wallet) throw new MintError('Sign in with a Solana wallet first');
    const one = new URL(request.url).searchParams.get('collection');
    return { wallet, nfts: await walletNfts(wallet, one && isAddress(one) ? one : null) };
  },
  { scope: 'my-nfts', max: 30 }
);
