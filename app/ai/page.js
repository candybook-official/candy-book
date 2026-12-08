import ComingSoon from '../../components/ComingSoon';
import AppHeader from '../../components/AppHeader';
import SiteFooter from '../../components/SiteFooter';
import AiStudio from '../../components/ai/AiStudio';
import { pageMeta } from '../../lib/meta';
import { tokenCa } from '../../lib/config';

export const dynamic = 'force-dynamic';

export const metadata = pageMeta({
  title: 'AI Generator',
  description: 'Make NFT art with the best image models, build a whole collection with traits and rarity, and launch it on Candybook in a few clicks.',
  path: '/ai',
});

export default function AiPage() {
  if (!tokenCa) return <ComingSoon />;
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container">
        <h1 className="page-title">AI Generator</h1>
        <AiStudio />
      </main>
      <SiteFooter />
    </div>
  );
}
