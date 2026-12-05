'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMe } from './client';

// The docs live on their own host (docs.candybook.fun) when NEXT_PUBLIC_DOCS_URL is set.
export const DOCS_HREF = process.env.NEXT_PUBLIC_DOCS_URL || '/docs';

const LINKS = [
  { href: '/', label: 'Explore', match: (p) => p === '/' || p.startsWith('/c/') || p.startsWith('/nft/') },
  { href: '/market', label: 'Marketplace', match: (p) => p.startsWith('/market') },
  { href: '/create', label: 'Create', match: (p) => p.startsWith('/create') },
  { href: '/dashboard', label: 'Dashboard', match: (p) => p.startsWith('/dashboard') },
  { href: DOCS_HREF, label: 'Docs', match: (p) => p.startsWith('/docs'), external: true },
  { href: '/wallet', label: 'Wallet', match: (p) => p.startsWith('/wallet') },
];

const ADMIN = { href: '/admin', label: 'Admin', match: (p) => p.startsWith('/admin') };

/** Main menu; the current section is highlighted. Admins also get an Admin link. */
export default function NavLinks({ vertical = false }) {
  const path = usePathname() || '/';
  const me = useMe();
  const links = me.isAdmin ? [...LINKS, ADMIN] : LINKS;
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
