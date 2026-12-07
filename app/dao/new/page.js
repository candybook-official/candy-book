import { pageMeta } from '../../../lib/meta';
import { daoUrl } from '../../../lib/config';
import DaoShell from '../../../components/dao/DaoShell';
import DaoNew from '../../../components/dao/DaoNew';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  return pageMeta({ fullTitle: 'New proposal · Candybook DAO', description: 'Propose something to the holders of the Candybook DAO.', path: '/new', site: daoUrl(), image: '/og/dao', noindex: true });
}

export default function NewProposalPage() {
  return (
    <DaoShell>
      <DaoNew />
    </DaoShell>
  );
}
