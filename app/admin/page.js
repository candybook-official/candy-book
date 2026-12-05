import { pageMeta } from '../../lib/meta';
import AppHeader from '../../components/AppHeader';
import SiteFooter from '../../components/SiteFooter';
import AdminPanel from '../../components/AdminPanel';

export const metadata = pageMeta({ title: 'Admin', path: '/admin', noindex: true });

export default function AdminPage() {
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container">
        <h1 className="page-title">Admin</h1>
        <AdminPanel />
      </main>
      <SiteFooter />
    </div>
  );
}
