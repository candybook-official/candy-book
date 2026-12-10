import { pageMeta } from '../../lib/meta';
import AppHeader from '../../components/AppHeader';
import SiteFooter from '../../components/SiteFooter';
import WatchlistView from '../../components/WatchlistView';

export const metadata = pageMeta({ title: 'Watchlist', description: 'Collections you starred: their floor, listings and the newest NFTs for sale.', path: '/watchlist', noindex: true });

export default function WatchlistPage() {
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container">
        <h1 className="page-title">Watchlist</h1>
        <WatchlistView />
      </main>
      <SiteFooter />
    </div>
  );
}
