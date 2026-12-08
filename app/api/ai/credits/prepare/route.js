import { route } from '../../../../../lib/api';
import { prepareTopup } from '../../../../../lib/ai/credits';

export const dynamic = 'force-dynamic';

/** Body: { usd }. Builds the $CANDYBOOK payment for AI credits. */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    return prepareTopup(user, b.usd);
  },
  { scope: 'ai-pay', max: 20 }
);
