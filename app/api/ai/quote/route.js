import { route } from '../../../../lib/api';
import { quote } from '../../../../lib/ai';

export const dynamic = 'force-dynamic';

/** Body: { model, input, style? } → { total, balance, enough } (USD micro). */
export const POST = route(async ({ request, user }) => quote(user, await request.json().catch(() => ({}))), { scope: 'ai-quote', max: 240 });
