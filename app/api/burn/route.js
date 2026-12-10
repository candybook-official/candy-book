import { route } from '../../../lib/api';
import { burnStats } from '../../../lib/stats';

export const dynamic = 'force-dynamic';

/** GET: $CANDYBOOK burned and sent to the treasury from fees, by source and per day, plus supply and fee tiers. */
export const GET = route(async () => burnStats(), { auth: false, scope: 'burn', max: 60 });
