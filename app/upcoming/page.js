import { pageMeta } from '../../lib/meta';
import AppHeader from '../../components/AppHeader';
import SiteFooter from '../../components/SiteFooter';
import UpcomingView from '../../components/UpcomingView';

export const metadata = pageMeta({ title: 'Upcoming mints', description: 'NFT mints starting soon on Candybook. Set a reminder and get a ping the moment they go live.', path: '/upcoming' });

export default function UpcomingPage() {
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container">
        <h1 className="page-title">Upcoming mints</h1>
        <p className="note">Mints starting soon. Press Remind me and the bell pings you the moment one goes live.</p>
        <UpcomingView />
      </main>
      <SiteFooter />
    </div>
  );
}
