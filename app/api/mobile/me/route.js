import { route } from '../../../../lib/api';

export const dynamic = 'force-dynamic';

/** Candybook app: who the session token belongs to. 401 when the token is missing or expired. */
export const GET = route(
  async ({ user }) => ({ user: { id: Number(user.id), wallet: user.wallet_address, x: user.x_username ?? null, admin: Boolean(user.is_admin) } }),
  { scope: 'mobile-me', max: 120 }
);
