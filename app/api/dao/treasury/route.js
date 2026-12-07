import { route } from '../../../../lib/api';
import { treasury } from '../../../../lib/dao';

export const dynamic = 'force-dynamic';

/** GET: treasury balances, recent activity and paid proposals (null until a treasury is set). */
export const GET = route(async () => ({ treasury: await treasury() }), { auth: false });
