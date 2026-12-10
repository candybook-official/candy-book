import ComingSoon from '../../components/ComingSoon';
import AppHeader from '../../components/AppHeader';
import SiteFooter from '../../components/SiteFooter';
import CollectionsTabs from '../../components/projects/CollectionsTabs';
import { pageMeta } from '../../lib/meta';
import { tokenCa } from '../../lib/config';

// Every collection launched on Candybook, 20 a page, and listed projects (outside collections).
export const dynamic = 'force-dynamic';

export const metadata = pageMeta({
  title: 'Collections',
  description: 'Every NFT collection launched on Candybook: live mints, sold-out drops and past launches on Solana.',
  path: '/collections',
});

export default function CollectionsPage() {
  if (!tokenCa) return <ComingSoon />;
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container">
        <div className="row between wrap gap-s">
          <h1 className="page-title">Collections</h1>
          <a className="pill-s watch-star" href="/upcoming">
            🔔 Upcoming mints
          </a>
        </div>
        <CollectionsTabs />
      </main>
      <SiteFooter />
    </div>
  );
}
