import ComingSoon from '../../../components/ComingSoon';
import AppHeader from '../../../components/AppHeader';
import SiteFooter from '../../../components/SiteFooter';
import RaffleView from '../../../components/raffles/RaffleView';
import { pageMeta } from '../../../lib/meta';
import { tokenCa } from '../../../lib/config';
import { publicRaffle } from '../../../lib/raffles';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }) {
  const { id } = await params;
  const r = await publicRaffle(id).catch(() => null);
  if (!r) return pageMeta({ title: 'Raffle', path: `/raffles/${id}`, noindex: true });
  return pageMeta({
    title: r.title,
    description: `Win ${r.prize} on Candybook. Tickets $${r.ticketUsd.toFixed(2)}, ${r.sold} of ${r.maxTickets} sold. ${r.description}`,
    path: `/raffles/${r.id}`,
    image: `/og/raffle/${r.id}`,
  });
}

export default async function RafflePage({ params }) {
  const { id } = await params;
  if (!tokenCa) return <ComingSoon />;
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container">
        <a className="link small back-link" href="/raffles">
          ← All raffles
        </a>
        <RaffleView id={String(id).slice(0, 36)} />
      </main>
      <SiteFooter />
    </div>
  );
}
