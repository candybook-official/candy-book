import { route } from '../../../../../lib/api';
import { endMint } from '../../../../../lib/collections';

export const dynamic = 'force-dynamic';

/** The creator ends a live mint early (rent and unused deposit are refunded). */
export const POST = route(async ({ user, params }) => ({ collection: await endMint(user, params.id) }), { scope: 'end', max: 5 });
