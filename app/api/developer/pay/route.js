import { route } from '../../../../lib/api';
import { preparePlanPayment } from '../../../../lib/api-keys';

export const dynamic = 'force-dynamic';

/** Body: { plan: 'builder' | 'pro' }. Builds the 30-day plan payment for the wallet to sign. */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    return preparePlanPayment(user, String(b.plan ?? ''));
  },
  { scope: 'developer-pay', max: 15 }
);
