'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMe } from './client';

// The docs live on their own host (docs.candybook.fun) when NEXT_PUBLIC_DOCS_URL is set.
export const DOCS_HREF = process.env.NEXT_PUBLIC_DOCS_URL || '/docs';

// Dashboard only shows for creators (anyone who has started or launched a collection).
const DASHBOARD = { href: '/dashboard', label: 'Dashboard', match: (p) => p.startsWith('/dashboard'), creators: true };

const LINKS = [
  { href: '/', label: 'Explore', match: (p) => p === '/' || p.startsWith('/collections') || p.startsWith('/c/') || p.startsWith('/nft/') },
  { href: '/market', label: 'Marketplace', match: (p) => p.startsWith('/market') },
  { href: '/raffles', label: 'Raffles', match: (p) => p.startsWith('/raffles') },
  { href: '/ai', label: 'AI Generator', match: (p) => p === '/ai' || p.startsWith('/ai/'), special: true },
  { href: '/create', label: 'Create', match: (p) => p.startsWith('/create') },
  DASHBOARD,
  { href: DOCS_HREF, label: 'Docs', match: (p) => p.startsWith('/docs'), external: true },
  { href: '/wallet', label: 'Wallet', match: (p) => p.startsWith('/wallet'), signedIn: true },
];

const ADMIN = { href: '/admin', label: 'Admin', match: (p) => p.startsWith('/admin') };

/** Main menu; the current section is highlighted. The AI Generator link stands out as a candy pill. Wallet shows once signed in, Dashboard for creators, Admin for admins. */
export default function NavLinks({ vertical = false }) {
  const path = usePathname() || '/';
  const me = useMe();
  const mine = LINKS.filter((l) => (!l.creators || me.isCreator) && (!l.signedIn || me.authenticated));
  const links = me.isAdmin ? [...mine, ADMIN] : mine;
  return (
    <nav className={vertical ? 'nav vertical' : 'nav'} aria-label="Main">
      {links.map((l) => {
        const on = l.match(path);
        const cls = [l.special ? 'nav-ai' : '', on ? 'on' : ''].filter(Boolean).join(' ');
        const props = { className: cls || undefined, 'aria-current': on ? 'page' : undefined };
        // Docs may be on another host, so it's a plain link.
        if (l.special) {
          return (
            <Link key={l.href} href={l.href} {...props}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12 2l1.9 5.6L19.5 9.5l-5.6 1.9L12 17l-1.9-5.6L4.5 9.5l5.6-1.9L12 2zM19 14l.9 2.6 2.6.9-2.6.9L19 21l-.9-2.6-2.6-.9 2.6-.9L19 14z" />
              </svg>
              {l.label}
            </Link>
          );
        }
        return l.external ? (
          <a key={l.href} href={l.href} {...props}>
            {l.label}
          </a>
        ) : (
          <Link key={l.href} href={l.href} {...props}>
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
