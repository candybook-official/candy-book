import ComingSoon from '../components/ComingSoon';
import AppHeader from '../components/AppHeader';
import SiteFooter from '../components/SiteFooter';
import Mark from '../components/Mark';
import ExploreGrid from '../components/ExploreGrid';
import TokenBox from '../components/TokenBox';
import FeaturedCarousel from '../components/FeaturedCarousel';
import HomeSections from '../components/HomeSections';
import { daoUrl, tokenCa } from '../lib/config';
import { liveFeatured } from '../lib/featured';
import { homeStats } from '../lib/home';

// Rendered per request: the token address is read at run time (it can change without a rebuild).
export const dynamic = 'force-dynamic';

export default async function Home() {
  if (!tokenCa) return <ComingSoon />;
  const [featured, stats] = await Promise.all([liveFeatured(), homeStats()]);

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
        {featured.length > 0 && (
          <section className="stack home-featured" aria-labelledby="featured-title">
            <h2 className="section-title big" id="featured-title">
              Featured projects
            </h2>
            <FeaturedCarousel items={featured} />
          </section>
        )}
        <HomeSections stats={stats} daoHref={daoUrl()} />
      </main>
      <SiteFooter />
    </div>
  );
}
