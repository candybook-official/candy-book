import { pageMeta } from '../../../lib/meta';
import { publicProfile } from '../../../lib/profiles';
import AppHeader from '../../../components/AppHeader';
import SiteFooter from '../../../components/SiteFooter';
import ProfileView from '../../../components/ProfileView';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }) {
  const { wallet } = await params;
  const p = await publicProfile(wallet, { limit: 1 }).catch(() => null);
  const who = p?.handle ? `@${p.handle}` : `${wallet.slice(0, 4)}…${wallet.slice(-4)}`;
  return pageMeta({ title: `${p?.name || who} on Candybook`, description: `Collections launched by ${who} on Candybook.`, path: `/u/${wallet}` });
}

export default async function ProfilePage({ params }) {
  const { wallet } = await params;
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container">
        <ProfileView wallet={wallet} />
      </main>
      <SiteFooter />
    </div>
  );
}
