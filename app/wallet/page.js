import { pageMeta } from '../../lib/meta';
import AppHeader from '../../components/AppHeader';
import SiteFooter from '../../components/SiteFooter';
import WalletView from '../../components/WalletView';

export const metadata = pageMeta({ title: 'Wallet', description: 'Your Candybook wallet: SOL and $CANDYBOOK balances, buy, sell, withdraw and your NFTs.', path: '/wallet', noindex: true });

export default function WalletPage() {
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container">
        <h1 className="page-title">Wallet</h1>
        <WalletView />
      </main>
      <SiteFooter />
    </div>
  );
}
