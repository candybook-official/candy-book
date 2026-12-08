import { route } from '../../../../lib/api';
import { generateOne } from '../../../../lib/ai';

export const dynamic = 'force-dynamic';

/** Body: { model, input, style? }. Charges the run and queues it. */
export const POST = route(async ({ request, user }) => generateOne(user, await request.json().catch(() => ({}))), { scope: 'ai-run', max: 60 });
