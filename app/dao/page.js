import { pageMeta } from '../../lib/meta';
import { daoUrl } from '../../lib/config';
import DaoShell from '../../components/dao/DaoShell';
import DaoHome from '../../components/dao/DaoHome';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  return pageMeta({
    fullTitle: 'Candybook DAO · Holders decide',
    description: 'The Candybook holder DAO: propose, vote for free with a wallet signature (rarer NFTs carry more weight), and steer the treasury.',
    path: '/',
    site: daoUrl(),
    image: '/og/dao',
  });
}

export default function DaoPage() {
  return (
    <DaoShell>
      <DaoHome />
    </DaoShell>
  );
}
