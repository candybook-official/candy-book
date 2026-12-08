import ComingSoon from '../../../components/ComingSoon';
import AppHeader from '../../../components/AppHeader';
import SiteFooter from '../../../components/SiteFooter';
import AddProject from '../../../components/projects/AddProject';
import { pageMeta } from '../../../lib/meta';
import { tokenCa } from '../../../lib/config';

export const dynamic = 'force-dynamic';

export const metadata = pageMeta({
  title: 'Add a project',
  description: 'List any verified Solana NFT collection on Candybook by its address. Its team can claim the page and edit it.',
  path: '/projects/add',
});

export default function AddProjectPage() {
  if (!tokenCa) return <ComingSoon />;
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container narrow">
        <h1 className="page-title">Add a project</h1>
        <p className="note">
          List any Solana NFT collection on Candybook, even one you don&apos;t own: it gets a page and can be traded here. If it&apos;s yours, claim it to edit the page.
        </p>
        <AddProject />
      </main>
      <SiteFooter />
    </div>
  );
}
