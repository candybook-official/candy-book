import { headers } from 'next/headers';
import Link from 'next/link';
import Mark from '../Mark';
import ThemeToggle from '../ThemeToggle';
import AuthButton from '../AuthButton';
import CandySky from '../CandySky';
import SiteFooter from '../SiteFooter';
import { siteUrl } from '../../lib/meta';
import { DaoBase } from './DaoContext';
import DaoNav from './DaoNav';
import MobileMenu from '../MobileMenu';

function onDaoHost(host) {
  if (host.startsWith('dao.')) return true;
  try {
    return Boolean(process.env.DAO_URL) && new URL(process.env.DAO_URL).host === host;
  } catch {
    return false;
  }
}

/**
 * The frame of every DAO page: the DAO header (its own menu, sign-in, a link back to Candybook), the page,
 * and the Candybook footer. On the DAO host, links to the main site are absolute.
 */
export default async function DaoShell({ children }) {
  const host = (await headers()).get('host') || '';
  const dao = onDaoHost(host);
  const base = dao ? '' : '/dao';
  const main = dao ? siteUrl : '';
  return (
    <div className="app-page dao-page">
      <CandySky />
      <header className="topbar app dao-topbar">
        <Link href={base || '/'} className="brand" aria-label="Candybook DAO home">
          <Mark width={56} title="Candybook" />
          <span className="wordmark small">
            candy<span className="accent">book</span>
          </span>
          <span className="dao-badge">DAO</span>
        </Link>
        <DaoBase base={base}>
          <DaoNav />
        </DaoBase>
        <div className="actions">
          <a className="link-btn small desktop-only" href={`${main}/`}>
            ← candybook.fun
          </a>
          <span className="desktop-only">
            <AuthButton />
          </span>
          <ThemeToggle floating />
          <DaoBase base={base}>
            <MobileMenu
              nav={<DaoNav vertical />}
              search={false}
              base={main}
              extra={
                <a className="menu-home-link" href={`${main}/`}>
                  ← Back to candybook.fun
                </a>
              }
            />
          </DaoBase>
        </div>
      </header>
      <main className="container dao-main">
        <DaoBase base={base}>{children}</DaoBase>
      </main>
      <SiteFooter base={main} />
    </div>
  );
}
