import { getAuthUserId } from '../../../lib/auth';
import { upsertUser } from '../../../lib/users';
import { isAdmin } from '../../../lib/admin';
import { verifiedByWallet } from '../../../lib/profiles';

export const dynamic = 'force-dynamic';

// POST /api/me -> verifies the Privy token, saves the user, returns their record.
export async function POST(request) {
  const userId = await getAuthUserId(request);
  if (!userId) return Response.json({ error: 'Not signed in' }, { status: 401 });
  try {
    const d = await upsertUser(userId);
    // A verified X account: its name and picture show in the header instead of the wallet address.
    const verified = d.user?.wallet_address ? (await verifiedByWallet([d.user.wallet_address]).catch(() => new Map())).get(d.user.wallet_address) : null;
    return Response.json({ ...d, isAdmin: isAdmin(d.user), profile: verified ?? null });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 });
  }
}
