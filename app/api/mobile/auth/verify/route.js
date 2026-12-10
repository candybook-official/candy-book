import { route } from '../../../../../lib/api';
import { signIn } from '../../../../../lib/mobile-auth';

export const dynamic = 'force-dynamic';

/** Candybook app: Body { wallet, message, signature (base64) } → { token, user }. */
export const POST = route(
  async ({ request }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    return signIn(b.wallet, String(b.message ?? '').slice(0, 1000), String(b.signature ?? '').slice(0, 3000));
  },
  { auth: false, scope: 'mobile-auth', max: 30 }
);
