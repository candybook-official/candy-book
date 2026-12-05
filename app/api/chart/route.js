import { route } from '../../../lib/api';
import { chartPair } from '../../../lib/chart';

export const dynamic = 'force-dynamic';

/** The DexScreener pair to chart for $CANDYBOOK (bonding curve, or the PumpSwap pool after it graduates). */
export const GET = route(async () => ({ chart: await chartPair() }), { auth: false });
