'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMe } from './client';

// The docs live on their own host (docs.candybook.fun) when NEXT_PUBLIC_DOCS_URL is set.
export const DOCS_HREF = process.env.NEXT_PUBLIC_DOCS_URL || '/docs';

// The pages either side of the AI Generator, in order. Dashboard only shows for creators (anyone who has
// started or launched a collection), Watchlist for anyone signed in, Admin for admins. The wallet is the balance button next to search.
const PAGES = [
  { href: '/', label: 'Explore', match: (p) => p === '/' || p.startsWith('/collections') || p.startsWith('/c/') || p.startsWith('/nft/') },
  { href: '/market', label: 'Marketplace', match: (p) => p.startsWith('/market') },
  { href: '/raffles', label: 'Raffles', match: (p) => p.startsWith('/raffles') },
  { href: '/create', label: 'Create', match: (p) => p.startsWith('/create') },
  // wide: only in the top menu on wider laptops (see .nav-wide); always in the phone menu
  { href: '/watchlist', label: 'Watchlist', match: (p) => p.startsWith('/watchlist'), signedIn: true, wide: true },
  { href: '/dashboard', label: 'Dashboard', match: (p) => p.startsWith('/dashboard'), creators: true },
  { href: '/admin', label: 'Admin', match: (p) => p.startsWith('/admin'), admins: true },
];

const AI = { href: '/ai', label: 'AI Generator', match: (p) => p === '/ai' || p.startsWith('/ai/') };

function PageLink({ l, path }) {
  const on = l.match(path);
  const cls = [on && 'on', l.wide && 'nav-wide'].filter(Boolean).join(' ');
  return (
    <Link href={l.href} className={cls || undefined} aria-current={on ? 'page' : undefined}>
      {l.label}
    </Link>
  );
}

function AiLink({ path }) {
  const on = AI.match(path);
  return (
    <Link href={AI.href} className={`nav-ai${on ? ' on' : ''}`} aria-current={on ? 'page' : undefined}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 2l1.9 5.6L19.5 9.5l-5.6 1.9L12 17l-1.9-5.6L4.5 9.5l5.6-1.9L12 2zM19 14l.9 2.6 2.6.9-2.6.9L19 21l-.9-2.6-2.6-.9 2.6-.9L19 14z" />
      </svg>
      {AI.label}
    </Link>
  );
}

/**
 * Main menu; the current section is highlighted. The AI Generator is a candy pill in the middle with
 * the other pages split evenly either side (with an odd number of pages, the extra one goes right).
 */
export default function NavLinks({ vertical = false }) {
  const path = usePathname() || '/';
  const me = useMe();
  const pages = PAGES.filter((l) => (!l.signedIn || me.authenticated) && (!l.creators || me.isCreator) && (!l.admins || me.isAdmin));
  const half = Math.floor(pages.length / 2);
  const left = pages.slice(0, half);
  const right = pages.slice(half);
  if (vertical) {
    return (
      <nav className="nav vertical" aria-label="Main">
        {left.map((l) => (
          <PageLink key={l.href} l={l} path={path} />
        ))}
        <AiLink path={path} />
        {right.map((l) => (
          <PageLink key={l.href} l={l} path={path} />
        ))}
      </nav>
    );
  }
  return (
    <nav className="nav split" aria-label="Main">
      <span className="nav-side left">
        {left.map((l) => (
          <PageLink key={l.href} l={l} path={path} />
        ))}
      </span>
      <AiLink path={path} />
      <span className="nav-side right">
        {right.map((l) => (
          <PageLink key={l.href} l={l} path={path} />
        ))}
      </span>
    </nav>
  );
}
