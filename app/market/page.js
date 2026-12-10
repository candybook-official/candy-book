import { pageMeta } from '../../lib/meta';
import AppHeader from '../../components/AppHeader';
import SiteFooter from '../../components/SiteFooter';
import MarketExplore from '../../components/MarketExplore';
import SignInGate from '../../components/SignInGate';
import WatchlistLink from '../../components/WatchlistLink';

export const metadata = pageMeta({ title: 'Marketplace', description: 'Buy and sell NFTs from Candybook collections: floors, offers and the newest listings, all paid in $CANDYBOOK.', path: '/market' });

export default function MarketPage() {
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container">
        <div className="row between wrap gap-s">
          <h1 className="page-title">Marketplace</h1>
          <WatchlistLink />
        </div>
        <SignInGate title="Sign in to explore the marketplace" text="Browse floors, offers and the newest listings, and trade NFTs from every Candybook collection.">
          <MarketExplore />
        </SignInGate>
      </main>
      <SiteFooter />
    </div>
  );
}
