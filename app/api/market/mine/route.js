import { route } from '../../../../lib/api';
import { myMarket } from '../../../../lib/market';

export const dynamic = 'force-dynamic';

/** The signed-in wallet's active listings and offers. */
export const GET = route(async ({ user }) => myMarket(user), { scope: 'market-mine', max: 60 });
