import { route } from '../../../lib/api';
import { overview } from '../../../lib/dao';

export const dynamic = 'force-dynamic';

/** GET: the DAO home (collection, stats, voting tiers, treasury). */
export const GET = route(async () => overview(), { auth: false });
