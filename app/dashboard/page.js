import { pageMeta } from '../../lib/meta';
import AppHeader from '../../components/AppHeader';
import SiteFooter from '../../components/SiteFooter';
import Dashboard from '../../components/Dashboard';

export const metadata = pageMeta({ title: 'Dashboard', description: 'Your collections on Candybook: launches in progress, live mints and creator tools.', path: '/dashboard', noindex: true });

export default function DashboardPage() {
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container">
        {/* the title is inside: people without a collection see a creators-only card instead */}
        <Dashboard />
      </main>
      <SiteFooter />
    </div>
  );
}
