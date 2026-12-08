import AppHeader from '../../components/AppHeader';
import SiteFooter from '../../components/SiteFooter';
import { pageMeta } from '../../lib/meta';
import { inviteUrl } from '../../lib/discord';
import { getSettings } from '../../lib/settings';

export const dynamic = 'force-dynamic';

export const metadata = pageMeta({
  title: 'Discord holder roles',
  description: 'Add the Candybook bot to any Discord server: members verify their wallet once and get roles for the NFTs and tokens they hold, kept in sync automatically.',
  path: '/discord',
});

const STEPS = [
  ['Add the bot', 'Invite Candybook to your server. It only asks for "Manage Roles".'],
  ['Run /setup', 'Pick a collection (or a token), how many a member needs, and the role it gives. Add as many as you like.'],
  ['Post /panel', 'Drop a Verify button in a channel. Members tap it, sign in with their wallet and get their roles.'],
  ['It stays in sync', 'Roles are re-checked through the day: buy in and you get the role, sell out and it goes.'],
];

export default async function DiscordPage() {
  const url = inviteUrl();
  const s = await getSettings();
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container narrow stack">
        <div className="stack gap-s">
          <h1 className="page-title flush">Discord holder roles</h1>
          <p className="note">
            The Candybook bot gives roles to holders in any Discord server: NFTs from any verified Solana collection, or a minimum balance of any token. Members verify once; roles update on their own.
          </p>
          {url ? (
            <a className="btn primary" href={url} target="_blank" rel="noopener noreferrer" data-umami-event="discord-add-bot">
              Add to Discord
            </a>
          ) : (
            <p className="note small">The bot is being set up. Check back soon.</p>
          )}
        </div>
        <section className="card stack">
          <h2 className="section-title">How it works</h2>
          <ol className="discord-steps">
            {STEPS.map(([t, d]) => (
              <li key={t}>
                <strong>{t}</strong>
                <span className="note">{d}</span>
              </li>
            ))}
          </ol>
        </section>
        <section className="card stack">
          <h2 className="section-title">Pricing</h2>
          <div className="discord-prices">
            <div className="discord-price">
              <strong>Free</strong>
              <span className="note">For collections launched on Candybook, and for $CANDYBOOK holder roles. Forever.</span>
            </div>
            <div className="discord-price">
              <strong>${s.discordUsdMonth} / month</strong>
              <span className="note">For other collections and tokens, after a 30-day free trial. Paid in $CANDYBOOK: half to the treasury, half burned.</span>
            </div>
          </div>
        </section>
        <section className="card stack gap-s">
          <h2 className="section-title">Commands</h2>
          <p className="note small">
            <code>/verify</code> link your wallet and get roles · <code>/roles</code> see the roles a server gives · <code>/setup</code> (managers) set up roles · <code>/panel</code> (managers) post the Verify button
          </p>
          <p className="note small">Tip: in Server Settings → Roles, drag the Candybook role above the roles it should give.</p>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
