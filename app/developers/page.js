import { pageMeta } from '../../lib/meta';
import AppHeader from '../../components/AppHeader';
import SiteFooter from '../../components/SiteFooter';
import Developers from '../../components/Developers';

export const metadata = pageMeta({ title: 'Developers', description: 'The Candybook API: marketplace data and trading for bots and apps. Free, Builder and Pro plans.', path: '/developers' });

export default function DevelopersPage() {
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container">
        <h1 className="page-title">Developers</h1>
        <Developers />
      </main>
      <SiteFooter />
    </div>
  );
}
