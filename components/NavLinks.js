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
  { href: '/create', label: 'Create', match: (p) => p.startsWith('/create') },
  DASHBOARD,
  { href: DOCS_HREF, label: 'Docs', match: (p) => p.startsWith('/docs'), external: true },
  { href: '/wallet', label: 'Wallet', match: (p) => p.startsWith('/wallet'), signedIn: true },
];

const ADMIN = { href: '/admin', label: 'Admin', match: (p) => p.startsWith('/admin') };

/** Main menu; the current section is highlighted. Wallet shows once signed in, Dashboard for creators, Admin for admins. */
export default function NavLinks({ vertical = false }) {
  const path = usePathname() || '/';
  const me = useMe();
  const mine = LINKS.filter((l) => (!l.creators || me.isCreator) && (!l.signedIn || me.authenticated));
  const links = me.isAdmin ? [...mine, ADMIN] : mine;
  return (
    <nav className={vertical ? 'nav vertical' : 'nav'} aria-label="Main">
      {links.map((l) => {
        const on = l.match(path);
        const props = { className: on ? 'on' : undefined, 'aria-current': on ? 'page' : undefined };
        // Docs may be on another host, so it's a plain link.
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
