import { route } from '../../../../lib/api';
import { cleanTraits } from '../../../../lib/market';
import { prepareMint, prepareMintBatch, prepareMintSweep, MintError } from '../../../../lib/mint';

export const dynamic = 'force-dynamic';

/**
 * Body: { collectionId, phase, ref?, item? }. Builds a mint transaction (phase price + live fee + co-signed mint).
 * With sweep: { collectionId, phase, ref?, sweep: { count, sort: random|rarity|idx, traits } } builds up to 10
 * mints at once (collections where buyers pick): { batch, skipped }.
 * With random: { collectionId, phase, ref?, random: { count } } builds up to 10 random mints at once (any
 * collection, random mints included): { batch, skipped }.
 */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    if (typeof b.collectionId !== 'string') throw new MintError('Bad request');
    const ref = typeof b.ref === 'string' ? b.ref.slice(0, 64) : null;
    if (b.sweep && typeof b.sweep === 'object') {
      const s = b.sweep;
      return prepareMintSweep(user, b.collectionId.slice(0, 36), Number(b.phase ?? 0), ref, { count: s.count, sort: String(s.sort ?? 'random'), traits: cleanTraits(s.traits) });
    }
    if (b.random && typeof b.random === 'object') {
      return prepareMintBatch(user, b.collectionId.slice(0, 36), Number(b.phase ?? 0), ref, b.random.count);
    }
    const item = Number.isInteger(b.item) && b.item >= 0 ? b.item : null;
    return prepareMint(user, b.collectionId.slice(0, 36), Number(b.phase ?? 0), ref, item);
  },
  { scope: 'mint', max: 40 }
);
