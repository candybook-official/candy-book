import { limitIp } from '../../../lib/rate-limit';
import { quoteFee } from '../../../lib/fees';
import { toPublicKey } from '../../../lib/solana';

export const dynamic = 'force-dynamic';

// GET /api/fee?wallet=<address> -> live fee quote (holder check runs every call)
export async function GET(request) {
  const blocked = limitIp(request, 'fee', 120);
  if (blocked) return blocked;
  const owner = toPublicKey(new URL(request.url).searchParams.get('wallet'));
  if (!owner) return Response.json({ error: 'Invalid wallet address' }, { status: 400 });
  try {
    return Response.json(await quoteFee(owner, { fresh: false }));
  } catch (e) {
    return Response.json({ error: e.message }, { status: 502 });
  }
}
