import ComingSoon from '../../../components/ComingSoon';
import AppHeader from '../../../components/AppHeader';
import SiteFooter from '../../../components/SiteFooter';
import RaffleNew from '../../../components/raffles/RaffleNew';
import { pageMeta } from '../../../lib/meta';
import { tokenCa } from '../../../lib/config';

export const dynamic = 'force-dynamic';

export const metadata = pageMeta({
  title: 'Start a raffle',
  description: 'Raffle an NFT, SOL or any token on Candybook: set the ticket price, how many tickets and how long it runs.',
  path: '/raffles/new',
});

export default function NewRafflePage() {
  if (!tokenCa) return <ComingSoon />;
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container narrow">
        <h1 className="page-title">Start a raffle</h1>
        <RaffleNew />
      </main>
      <SiteFooter />
    </div>
  );
}
