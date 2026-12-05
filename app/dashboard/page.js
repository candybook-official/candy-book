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
        <h1 className="page-title">Your collections</h1>
        <Dashboard />
      </main>
      <SiteFooter />
    </div>
  );
}
