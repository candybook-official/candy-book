import { route } from '../../../../../lib/api';
import { ApiError, submitPlanPayment } from '../../../../../lib/api-keys';

export const dynamic = 'force-dynamic';

/** Body: { id, signed }. Sends the signed plan payment; the plan starts when it confirms. */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    if (typeof b.id !== 'string' || typeof b.signed !== 'string') throw new ApiError('Bad request');
    return submitPlanPayment(user, b.id, b.signed);
  },
  { scope: 'developer-pay-submit', max: 15 }
);
