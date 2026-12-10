import { route } from '../../../lib/api';
import { portfolio } from '../../../lib/alerts';
import { CollectionError } from '../../../lib/collections';

export const dynamic = 'force-dynamic';

/** GET: what your Candybook NFTs are worth at each collection's floor, now and yesterday. */
export const GET = route(
  async ({ user }) => {
    if (!user.wallet_address) throw new CollectionError('Sign in with a wallet first');
    return portfolio(user);
  },
  { scope: 'portfolio', max: 30 }
);
