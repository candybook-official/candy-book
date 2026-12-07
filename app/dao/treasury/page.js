import { pageMeta } from '../../../lib/meta';
import { daoUrl } from '../../../lib/config';
import DaoShell from '../../../components/dao/DaoShell';
import DaoTreasury from '../../../components/dao/DaoTreasury';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  return pageMeta({ fullTitle: 'Treasury · Candybook DAO', description: 'The Candybook DAO treasury, its balances and every payment holders voted for.', path: '/treasury', site: daoUrl(), image: '/og/dao' });
}

export default function TreasuryPage() {
  return (
    <DaoShell>
      <DaoTreasury />
    </DaoShell>
  );
}
