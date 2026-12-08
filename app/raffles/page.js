import ComingSoon from '../../components/ComingSoon';
import AppHeader from '../../components/AppHeader';
import SiteFooter from '../../components/SiteFooter';
import RaffleList from '../../components/raffles/RaffleList';
import SignInGate from '../../components/SignInGate';
import { pageMeta } from '../../lib/meta';
import { tokenCa } from '../../lib/config';

export const dynamic = 'force-dynamic';

export const metadata = pageMeta({
  title: 'Raffles',
  description: 'Win NFTs, SOL and tokens on Candybook. Anyone can start a raffle; prizes wait in escrow and every draw is provably fair.',
  path: '/raffles',
});

export default function RafflesPage() {
  if (!tokenCa) return <ComingSoon />;
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container">
        <h1 className="page-title">Raffles</h1>
        <SignInGate title="Sign in to explore raffles" text="Win NFTs, SOL and tokens, or start your own raffle. Prizes wait in escrow and every draw is provably fair.">
          <div className="row between wrap gap-s raffle-head">
            <p className="note">Win NFTs, SOL and tokens. Prizes wait in escrow and every draw is provably fair.</p>
            <a className="btn primary" href="/raffles/new" data-umami-event="raffle-start-click">
              Start a raffle
            </a>
          </div>
          <RaffleList />
        </SignInGate>
      </main>
      <SiteFooter />
    </div>
  );
}
