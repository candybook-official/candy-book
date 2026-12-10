import Mark from './Mark';
import { runtime, runtimeSymbol } from './runtime';
import FooterMenu from './FooterMenu';

// Site footer: the main menu, legal pages and social links (X_URL / DISCORD_URL / TELEGRAM_URL, set in
// .env.local or from /admin > Environment; an empty one hides its icon).

const MENU = [
  { href: '/', label: 'Explore' },
  { href: '/market', label: 'Marketplace' },
  { href: '/upcoming', label: 'Upcoming mints' },
  { href: '/watchlist', label: 'Watchlist', signedIn: true }, // signed-in only
  { href: '/ai', label: 'AI Generator' },
  { href: '/raffles', label: 'Raffles' },
  { href: '/leaderboard', label: 'Leaderboard' },
  { href: '/burn', label: 'Burn tracker' },
  { href: '/create', label: 'Create' },
  { href: '/dashboard', label: 'Dashboard', creators: true }, // creators only (see FooterMenu)
  { href: process.env.NEXT_PUBLIC_DOCS_URL || '/docs', label: 'Docs' },
  { href: '/wallet', label: 'Wallet', signedIn: true }, // signed-in only
  { href: '/developers', label: 'Developers' },
  { href: '/discord', label: 'Discord bot' },
];

const LEGAL = [
  { href: '/terms', label: 'Terms and Conditions' },
  { href: '/privacy', label: 'Privacy Policy' },
];

function XIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

function DiscordIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M20.317 4.37a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.74 19.74 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.1 13.1 0 0 1-1.872-.892.077.077 0 0 1-.008-.128c.126-.094.252-.192.372-.291a.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.009c.12.1.246.198.373.292a.077.077 0 0 1-.006.127 12.3 12.3 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.84 19.84 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.095 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.095 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
    </svg>
  );
}

function TelegramIcon() {
  return (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M21.94 4.3a1.3 1.3 0 0 0-1.33-.2L2.9 11.03c-.9.36-.88 1.64.04 1.96l4.47 1.55 1.72 5.39c.22.7 1.11.9 1.62.37l2.5-2.57 4.65 3.43c.6.44 1.45.12 1.6-.6l3.07-14.84a1.3 1.3 0 0 0-.63-1.42zM9.85 14.2l-.53 3.53-1.2-3.76 9.86-6.6-8.13 6.83z" />
    </svg>
  );
}

/** `base` (the main site's address) makes the links absolute, for pages on another host such as the DAO. */
export default function SiteFooter({ base = '' }) {
  const at = (href) => (base && href.startsWith('/') ? `${base}${href}` : href);
  const menu = [...MENU, { href: runtime.daoUrl || '/dao', label: 'DAO' }];
  const x = runtime.xUrl;
  const discord = runtime.discordUrl;
  const telegram = runtime.telegramUrl;
  const year = new Date().getFullYear();
  const symbol = runtimeSymbol;
  return (
    <footer className="site-footer">
      <div className="footer-candy" aria-hidden="true" />
      <div className="footer-inner">
        <div className="footer-brand">
          <a href={at('/')} className="brand" aria-label="Candybook home">
            <Mark width={64} title="Candybook" />
            <span className="wordmark small">
              candy<span className="accent">book</span>
            </span>
          </a>
          <p className="note">The sweetest NFT launchpad on Solana.</p>
          {(x || discord || telegram) && (
            <div className="footer-social">
              {x && (
                <a className="social-btn" href={x} target="_blank" rel="noopener noreferrer" aria-label="Candybook on X" title="X">
                  <XIcon />
                </a>
              )}
              {discord && (
                <a className="social-btn discord" href={discord} target="_blank" rel="noopener noreferrer" aria-label="Candybook on Discord" title="Discord">
                  <DiscordIcon />
                </a>
              )}
              {telegram && (
                <a className="social-btn telegram" href={telegram} target="_blank" rel="noopener noreferrer" aria-label="Candybook on Telegram" title="Telegram">
                  <TelegramIcon />
                </a>
              )}
            </div>
          )}
        </div>
        <nav className="footer-col footer-menu" aria-label="Footer menu">
          <span className="footer-head">Menu</span>
          {/* desktop: columns of six; phones: two columns */}
          <FooterMenu links={menu} base={base} />
        </nav>
        <nav className="footer-col" aria-label="Legal">
          <span className="footer-head">Legal</span>
          {LEGAL.map((l) => (
            <a key={l.href} href={at(l.href)}>
              {l.label}
            </a>
          ))}
        </nav>
      </div>
      <div className="footer-base">
        <span>© {year} Candybook</span>
        <span>Every payment in ${symbol} 🍬</span>
      </div>
    </footer>
  );
}
