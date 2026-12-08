'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useDaoHref } from './DaoContext';

const LINKS = [
  { path: '/', label: 'Votes', match: (p) => p === '/' || p.startsWith('/p/') },
  { path: '/new', label: 'Propose', match: (p) => p === '/new' },
  { path: '/treasury', label: 'Treasury', match: (p) => p === '/treasury' },
  { path: '/me', label: 'My DAO', match: (p) => p === '/me' },
];

/** The DAO menu; the current page is highlighted. */
export default function DaoNav({ vertical = false }) {
  const href = useDaoHref();
  const raw = usePathname() || '/';
  const path = raw.replace(/^\/dao(?=\/|$)/, '') || '/';
  return (
    <nav className={vertical ? 'nav vertical dao-nav' : 'nav dao-nav'} aria-label="DAO">
      {LINKS.map((l) => {
        const on = l.match(path);
        return (
          <Link key={l.path} href={href(l.path)} className={on ? 'on' : undefined} aria-current={on ? 'page' : undefined}>
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
