import { getAuthUserId } from '../../../lib/auth';
import { upsertUser } from '../../../lib/users';
import { isAdmin } from '../../../lib/admin';
import { verifiedByWallet } from '../../../lib/profiles';
import { query } from '../../../lib/db';

export const dynamic = 'force-dynamic';

// POST /api/me -> verifies the Privy token, saves the user, returns their record (with isAdmin and creator).
export async function POST(request) {
  const userId = await getAuthUserId(request);
  if (!userId) return Response.json({ error: 'Not signed in' }, { status: 401 });
  try {
    const d = await upsertUser(userId);
    // A verified X account: its name and picture show in the header instead of the wallet address.
    const verified = d.user?.wallet_address ? (await verifiedByWallet([d.user.wallet_address]).catch(() => new Map())).get(d.user.wallet_address) : null;
    // A creator (has started or launched a collection) sees the Dashboard in the menus.
    const [own] = d.user?.id ? await query("SELECT COUNT(*) AS n FROM collections WHERE creator_user_id = ? AND status <> 'DELETING'", [d.user.id]).catch(() => [{ n: 0 }]) : [{ n: 0 }];
    return Response.json({ ...d, isAdmin: isAdmin(d.user), creator: Number(own?.n ?? 0) > 0, profile: verified ?? null });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 });
  }
}
