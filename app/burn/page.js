import { pageMeta } from '../../lib/meta';
import AppHeader from '../../components/AppHeader';
import SiteFooter from '../../components/SiteFooter';
import BurnView from '../../components/BurnView';

export const metadata = pageMeta({ title: 'Burn tracker', description: 'Every $CANDYBOOK burned from Candybook fees: totals, daily burns, where they come from and the holder fee tier.', path: '/burn' });

export default function BurnPage() {
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container">
        <h1 className="page-title">Burn tracker</h1>
        <BurnView />
      </main>
      <SiteFooter />
    </div>
  );
}
