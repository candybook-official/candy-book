import { route } from '../../../../lib/api';
import { me, setDelegate } from '../../../../lib/dao';

export const dynamic = 'force-dynamic';

/** GET: your NFTs, voting power, delegation, votes and holder perks. */
export const GET = route(async ({ user }) => me(user), { scope: 'dao', max: 60 });

/** POST { delegate: wallet | '' }: hand your voting power to another wallet (or take it back). */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    return setDelegate(user.wallet_address, b.delegate);
  },
  { scope: 'dao', max: 20 }
);
