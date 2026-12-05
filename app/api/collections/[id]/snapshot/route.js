import { getRequestUser } from '../../../../../lib/users';
import { limit, tooMany } from '../../../../../lib/rate-limit';
import { getOwnedCollection } from '../../../../../lib/collections';
import { collectionHolders } from '../../../../../lib/das';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** Holder snapshot as a CSV download: wallet, count (creator only). */
export async function GET(request, { params }) {
  const user = await getRequestUser(request).catch(() => null);
  if (!user) return Response.json({ error: 'Sign in first' }, { status: 401 });
  const rl = limit('snapshot', user.id, 6);
  if (!rl.ok) return tooMany(rl);
  try {
    const { id } = await params;
    const c = await getOwnedCollection(user, id);
    if (!c.collection_address) return Response.json({ error: 'This collection is not on-chain yet' }, { status: 400 });
    const holders = await collectionHolders(c.collection_address);
    const csv = ['wallet,count', ...holders.map((h) => `${h.wallet},${h.count}`)].join('\n');
    return new Response(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${c.slug}-holders-${new Date().toISOString().slice(0, 10)}.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (e) {
    return Response.json({ error: e.message || 'Snapshot failed' }, { status: 400 });
  }
}
