import ComingSoon from '../../../../components/ComingSoon';
import AppHeader from '../../../../components/AppHeader';
import SiteFooter from '../../../../components/SiteFooter';
import ClaimBox from '../../../../components/projects/ClaimBox';
import { pageMeta } from '../../../../lib/meta';
import { tokenCa } from '../../../../lib/config';
import { getBySlug } from '../../../../lib/collections';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }) {
  const { slug } = await params;
  return pageMeta({ title: 'Claim a project', path: `/projects/claim/${slug}`, noindex: true });
}

export default async function ClaimPage({ params }) {
  const { slug } = await params;
  if (!tokenCa) return <ComingSoon />;
  const c = await getBySlug(slug).catch(() => null);
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container narrow">
        <h1 className="page-title">Claim {c?.status === 'EXTERNAL' ? c.name : 'a project'}</h1>
        {c?.status === 'EXTERNAL' ? (
          <div className="card stack">
            <p className="note">
              Prove this collection is yours by signing a free message with its update authority or a verified creator wallet. Then you can edit its page from your Dashboard.
            </p>
            <ClaimBox slug={c.slug} />
          </div>
        ) : (
          <p className="error">Project not found.</p>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
