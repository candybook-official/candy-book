import Mark from './Mark';
import ThemeToggle from './ThemeToggle';
import TokenBox from './TokenBox';
import { runtime } from './runtime';
import Decor from './Decor';

// The same page as candy-book-coming-soon. Shown on every route until the contract address is set.
export default function ComingSoon() {
  const xUrl = runtime.xUrl || 'https://x.com/candybookdotfun';
  const year = new Date().getFullYear();

  return (
    <div className="page">
      <Decor />

      <header className="topbar">
        <a href="/" className="brand" aria-label="Candybook home">
          <Mark width={64} title="Candybook" />
          <span className="wordmark small">
            candy<span className="accent">book</span>
          </span>
        </a>
        <ThemeToggle />
      </header>

      <main className="hero">
        <span className="badge">Coming soon</span>

        <Mark width={260} className="hero-mark" title="Candybook mark" />

        <h1 className="wordmark big">
          candy<span className="accent">book</span>
        </h1>

        <p className="tagline">The sweetest NFT launchpad on Solana</p>
        <p className="sub">
          Launch, mint and trade NFT collections. Tradable from day one, every payment in $CANDYBOOK.
        </p>

        <ul className="pills" aria-label="What you can do on Candybook">
          <li className="pill pink">Launch</li>
          <li className="pill mint">Mint</li>
          <li className="pill lavender">Trade</li>
        </ul>

        <TokenBox ca="" />

        {xUrl && (
          <a className="x-btn" href={xUrl} target="_blank" rel="noopener noreferrer">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
            </svg>
            Follow for the launch
          </a>
        )}
      </main>

      <footer className="footer">© {year} Candybook</footer>
    </div>
  );
}
