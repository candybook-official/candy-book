import AppHeader from '../../../components/AppHeader';
import SiteFooter from '../../../components/SiteFooter';
import DiscordSetup from '../../../components/discord/DiscordSetup';
import { pageMeta } from '../../../lib/meta';

export const dynamic = 'force-dynamic';
export const metadata = pageMeta({ title: 'Discord setup', path: '/discord/setup', noindex: true });

export default async function DiscordSetupPage({ searchParams }) {
  const { t } = await searchParams;
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container narrow">
        <h1 className="page-title">Holder roles</h1>
        <DiscordSetup token={typeof t === 'string' ? t : ''} />
      </main>
      <SiteFooter />
    </div>
  );
}
