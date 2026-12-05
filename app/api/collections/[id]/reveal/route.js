import { route } from '../../../../../lib/api';
import { requestReveal } from '../../../../../lib/collections';

export const dynamic = 'force-dynamic';

/** Hidden mint: reveal the art now (later mints are revealed as they happen). */
export const POST = route(async ({ user, params }) => ({ collection: await requestReveal(user, params.id) }), { scope: 'reveal', max: 5 });
