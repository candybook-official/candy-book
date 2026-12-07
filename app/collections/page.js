import ComingSoon from '../../components/ComingSoon';
import AppHeader from '../../components/AppHeader';
import SiteFooter from '../../components/SiteFooter';
import ExploreGrid from '../../components/ExploreGrid';
import FeaturedSection from '../../components/FeaturedSection';
import { pageMeta } from '../../lib/meta';
import { tokenCa } from '../../lib/config';
import { liveFeatured } from '../../lib/featured';

// Every collection launched on Candybook, 20 a page, with the featured projects on top.
export const dynamic = 'force-dynamic';

export const metadata = pageMeta({
  title: 'All collections',
  description: 'Every NFT collection launched on Candybook: live mints, sold-out drops and past launches on Solana.',
  path: '/collections',
});

export default async function CollectionsPage() {
  if (!tokenCa) return <ComingSoon />;
  const featured = await liveFeatured();
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container">
        <h1 className="page-title">All collections</h1>
        <FeaturedSection items={featured} />
        <section className="stack explore">
          <h2 className="section-title big">Collections</h2>
          <ExploreGrid perPage={20} />
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
