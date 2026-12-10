import { route } from '../../../../lib/api';
import { PoolError, prepareBuy, preparePoolSweep, prepareSell } from '../../../../lib/pool';
import { cleanTraits } from '../../../../lib/market';

export const dynamic = 'force-dynamic';

/**
 * Body: { collectionId, action: 'sell' | 'buy', asset } builds a pool trade for the signed-in wallet to sign;
 * { collectionId, action: 'sweep', count, sort? (new|old|rarity), traits? } builds several ({ batch: [...] }).
 */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    if (typeof b.collectionId !== 'string') throw new PoolError('Bad request');
    const asset = typeof b.asset === 'string' ? b.asset.slice(0, 64) : null;
    if (b.action === 'sell') return prepareSell(user, b.collectionId.slice(0, 36), asset);
    if (b.action === 'buy') return prepareBuy(user, b.collectionId.slice(0, 36), asset);
    if (b.action === 'sweep') return preparePoolSweep(user, b.collectionId.slice(0, 36), { count: b.count, sort: String(b.sort ?? 'new'), traits: cleanTraits(b.traits) });
    throw new PoolError('Bad request');
  },
  { scope: 'pool', max: 40 }
);
