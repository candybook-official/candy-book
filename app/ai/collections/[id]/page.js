import ComingSoon from '../../../../components/ComingSoon';
import AppHeader from '../../../../components/AppHeader';
import SiteFooter from '../../../../components/SiteFooter';
import AiProject from '../../../../components/ai/AiProject';
import { pageMeta } from '../../../../lib/meta';
import { tokenCa } from '../../../../lib/config';

export const dynamic = 'force-dynamic';

export const metadata = pageMeta({ title: 'AI collection', path: '/ai', noindex: true });

export default async function AiCollectionPage({ params }) {
  const { id } = await params;
  if (!tokenCa) return <ComingSoon />;
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container">
        <AiProject id={String(id).slice(0, 36)} />
      </main>
      <SiteFooter />
    </div>
  );
}
