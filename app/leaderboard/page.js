import { pageMeta } from '../../lib/meta';
import AppHeader from '../../components/AppHeader';
import SiteFooter from '../../components/SiteFooter';
import LeaderboardView from '../../components/LeaderboardView';

export const metadata = pageMeta({ title: 'Leaderboard', description: 'Top collectors, traders and creators on Candybook, and the points season.', path: '/leaderboard' });

export default function LeaderboardPage() {
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container">
        <h1 className="page-title">Leaderboard</h1>
        <LeaderboardView />
      </main>
      <SiteFooter />
    </div>
  );
}
