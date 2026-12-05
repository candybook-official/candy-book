import { pageMeta } from '../../../lib/meta';
import AppHeader from '../../../components/AppHeader';
import SiteFooter from '../../../components/SiteFooter';
import ManageCollection from '../../../components/ManageCollection';

export const metadata = pageMeta({ title: 'Manage collection', description: 'Creator tools: page details, airdrops, holder snapshot, share and embed.', path: '/dashboard', noindex: true });

export default async function ManagePage({ params }) {
  const { id } = await params;
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container">
        <h1 className="page-title">Manage collection</h1>
        <ManageCollection id={id} />
      </main>
      <SiteFooter />
    </div>
  );
}
