import { route } from '../../../../lib/api';
import { studio } from '../../../../lib/ai';

export const dynamic = 'force-dynamic';

/** GET: the models you can use (with prices), your AI credits and the smallest top-up. */
export const GET = route(async ({ user }) => studio(user), { scope: 'ai', max: 600 });
