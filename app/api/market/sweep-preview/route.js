import { route } from '../../../../lib/api';
import { MarketError, cleanTraits, sweepPreview } from '../../../../lib/market';
import { mintSweepPreview } from '../../../../lib/mint';
import { poolSweepPreview } from '../../../../lib/pool';

export const dynamic = 'force-dynamic';

/**
 * Body: { source: 'listings' | 'pool' | 'mint', collectionId, count, maxUsd?, sort?, traits?, phase? }.
 * What a sweep with those choices would buy (or mint) right now: { matches, count, totalUsd } (before fees).
 */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    if (typeof b.collectionId !== 'string') throw new MarketError('Bad request');
    const opts = { collectionId: b.collectionId.slice(0, 36), count: b.count, maxUsd: b.maxUsd, sort: String(b.sort ?? ''), traits: cleanTraits(b.traits) };
    if (b.source === 'pool') return poolSweepPreview(opts.collectionId, opts);
    if (b.source === 'mint') return mintSweepPreview(opts.collectionId, { phase: b.phase, count: opts.count, sort: opts.sort || 'random', traits: opts.traits });
    return sweepPreview(user, opts);
  },
  { scope: 'sweep-preview', max: 60 }
);
