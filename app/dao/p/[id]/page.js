import { pageMeta } from '../../../../lib/meta';
import { daoUrl } from '../../../../lib/config';
import { getProposal } from '../../../../lib/dao';
import DaoShell from '../../../../components/dao/DaoShell';
import DaoProposal from '../../../../components/dao/DaoProposal';

export const dynamic = 'force-dynamic';

const LEAD = { active: 'Vote now', passed: 'Passed', executed: 'Passed', failed: 'Did not pass', 'no-quorum': 'No quorum', cancelled: 'Cancelled' };

export async function generateMetadata({ params }) {
  const { id } = await params;
  const n = Number(id) || 0;
  // Proposals still in review aren't public: their preview is the plain DAO card.
  const v = await getProposal(n).catch(() => null);
  if (!v) return pageMeta({ fullTitle: 'Proposal · Candybook DAO', path: `/p/${n}`, site: daoUrl(), image: '/og/dao', noindex: true });
  const excerpt = String(v.body).replace(/\s+/g, ' ').slice(0, 150);
  return pageMeta({
    fullTitle: `${v.title} · Candybook DAO`,
    description: `${LEAD[v.phase] ?? 'Proposal'} · ${excerpt}`,
    path: `/p/${v.id}`,
    site: daoUrl(),
    image: `/og/dao/p/${v.id}`,
  });
}

export default async function ProposalPage({ params }) {
  const { id } = await params;
  return (
    <DaoShell>
      <DaoProposal id={Number(id) || 0} />
    </DaoShell>
  );
}
