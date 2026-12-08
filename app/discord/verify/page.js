import AppHeader from '../../../components/AppHeader';
import SiteFooter from '../../../components/SiteFooter';
import DiscordVerify from '../../../components/discord/DiscordVerify';
import { pageMeta } from '../../../lib/meta';

export const dynamic = 'force-dynamic';
export const metadata = pageMeta({ title: 'Verify for Discord', path: '/discord/verify', noindex: true });

export default async function DiscordVerifyPage({ searchParams }) {
  const { t } = await searchParams;
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container narrow">
        <h1 className="page-title">Verify your wallet</h1>
        <DiscordVerify token={typeof t === 'string' ? t : ''} />
      </main>
      <SiteFooter />
    </div>
  );
}
