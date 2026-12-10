import { route } from '../../../../../lib/api';
import { challenge } from '../../../../../lib/mobile-auth';

export const dynamic = 'force-dynamic';

/** Candybook app: Body { wallet } → the sign-in message for the wallet to sign. */
export const POST = route(
  async ({ request }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    return challenge(String(b.wallet ?? '').trim());
  },
  { auth: false, scope: 'mobile-auth', max: 30 }
);
