import { route } from '../../../../lib/api';
import { CollectionError, getBySlug, getPhases, publicView } from '../../../../lib/collections';
import { getAnalytics, getPreviewItems } from '../../../../lib/analytics';
import { poolState } from '../../../../lib/pool';
import { verifiedByWallet } from '../../../../lib/profiles';

export const dynamic = 'force-dynamic';

/** Public collection page data: details, phases, preview and analytics. */
export const GET = route(
  async ({ params }) => {
    const c = await getBySlug(params.slug);
    if (!c || !['LIVE', 'ENDING', 'CLOSED', 'EXTERNAL'].includes(c.status)) throw new CollectionError('Collection not found');
    // Third-party collections are marketplace-only: no mint, pool, preview or mint analytics.
    if (c.status === 'EXTERNAL') return { collection: { ...publicView(c), creatorProfile: null }, analytics: null, preview: [], pool: null };
    const phases = await getPhases(c.id);
    const [analytics, preview, pool, creators] = await Promise.all([
      getAnalytics(c, phases),
      getPreviewItems(c, 12),
      poolState(c).catch(() => null),
      verifiedByWallet([c.creator_wallet]).catch(() => new Map()),
    ]);
    return { collection: { ...publicView(c, phases), creatorProfile: creators.get(c.creator_wallet) ?? null }, analytics, preview, pool };
  },
  { auth: false }
);
