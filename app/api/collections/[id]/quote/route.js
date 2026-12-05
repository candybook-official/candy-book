import { route } from '../../../../../lib/api';
import { getQuote } from '../../../../../lib/collections';

export const dynamic = 'force-dynamic';

/** What the launch costs right now (SOL deposit + launch fee). */
export const GET = route(async ({ user, params }) => ({ quote: await getQuote(user, params.id) }));
