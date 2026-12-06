import ComingSoon from '../components/ComingSoon';
import AppHeader from '../components/AppHeader';
import SiteFooter from '../components/SiteFooter';
import Mark from '../components/Mark';
import ExploreGrid from '../components/ExploreGrid';
import TokenBox from '../components/TokenBox';
import TokenChart from '../components/TokenChart';
import { tokenCa } from '../lib/config';

// Rendered per request: the token address is read at run time (it can change without a rebuild).
export const dynamic = 'force-dynamic';

export default function Home() {
  if (!tokenCa) return <ComingSoon />;

  return (
    <div className="app-page">
      <AppHeader />
      <main className="container">
        <section className="intro">
          <Mark width={160} title="Candybook mark" />
          <h1 className="wordmark mid">
            candy<span className="accent">book</span>
          </h1>
          <p className="tagline">The sweetest NFT launchpad on Solana</p>
          <TokenBox ca={tokenCa} />
          <div className="row">
            <a className="btn primary" href="/create">Launch a collection</a>
            <a className="btn ghost" href="/wallet">Open your wallet</a>
          </div>
        </section>
        <section className="stack explore">
          <h2 className="section-title big">Collections</h2>
          <ExploreGrid />
        </section>
        <TokenChart />
      </main>
      <SiteFooter />
    </div>
  );
}
