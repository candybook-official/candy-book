import { pageMeta } from '../../../lib/meta';
import { daoUrl } from '../../../lib/config';
import DaoShell from '../../../components/dao/DaoShell';
import DaoMe from '../../../components/dao/DaoMe';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  return pageMeta({ fullTitle: 'My DAO · Candybook DAO', description: 'Your voting power, NFTs, delegation and votes in the Candybook DAO.', path: '/me', site: daoUrl(), image: '/og/dao', noindex: true });
}

export default function MyDaoPage() {
  return (
    <DaoShell>
      <DaoMe />
    </DaoShell>
  );
}
