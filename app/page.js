import ComingSoon from '../components/ComingSoon';
import AppHeader from '../components/AppHeader';
import SiteFooter from '../components/SiteFooter';
import Mark from '../components/Mark';
import ExploreGrid from '../components/ExploreGrid';
import TokenBox from '../components/TokenBox';
import TokenChart from '../components/TokenChart';

export default function Home() {
  if (!process.env.NEXT_PUBLIC_TOKEN_CA) return <ComingSoon />;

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
          {process.env.NEXT_PUBLIC_TOKEN_CA && <TokenBox ca={process.env.NEXT_PUBLIC_TOKEN_CA} />}
          <div className="row">
            <a className="btn primary" href="/create">Launch a collection</a>
            <a className="btn ghost" href="/wallet">Open your wallet</a>
          </div>
        </section>
        <section className="stack explore">
          <h2 className="section-title big">Collections</h2>
          <ExploreGrid />
        </section>
        {process.env.NEXT_PUBLIC_TOKEN_CA && <TokenChart />}
      </main>
      <SiteFooter />
    </div>
  );
}
