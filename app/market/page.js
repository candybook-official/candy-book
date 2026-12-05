import { pageMeta } from '../../lib/meta';
import AppHeader from '../../components/AppHeader';
import SiteFooter from '../../components/SiteFooter';
import MarketExplore from '../../components/MarketExplore';

export const metadata = pageMeta({ title: 'Marketplace', description: 'Buy and sell NFTs from Candybook collections: floors, offers and the newest listings, all paid in $CANDYBOOK.', path: '/market' });

export default function MarketPage() {
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container">
        <h1 className="page-title">Marketplace</h1>
        <MarketExplore />
      </main>
      <SiteFooter />
    </div>
  );
}
