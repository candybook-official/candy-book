import { pageMeta } from '../../lib/meta';
import AppHeader from '../../components/AppHeader';
import SiteFooter from '../../components/SiteFooter';
import CreateWizard from '../../components/CreateWizard';

export const metadata = pageMeta({ title: 'Launch a collection', description: 'Launch your NFT collection on Solana in minutes: upload a zip, set your price and phases, and go live.', path: '/create' });

export default function CreatePage() {
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container narrow">
        <h1 className="page-title">Launch a collection</h1>
        <CreateWizard />
      </main>
      <SiteFooter />
    </div>
  );
}
