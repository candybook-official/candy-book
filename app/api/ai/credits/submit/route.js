import { route } from '../../../../../lib/api';
import { submitTopup } from '../../../../../lib/ai/credits';

export const dynamic = 'force-dynamic';

/** Body: { id, signed }. Sends the payment and adds the credits. */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    return submitTopup(user, b.id, b.signed);
  },
  { scope: 'ai-pay', max: 20 }
);
