import { NextResponse } from 'next/server';
import { PREVIEW_COOKIE, isPreviewing, siteMode } from './lib/site-mode';

/*
 * 1. Docs: the docs pages live under /docs in this app. On the docs host (docs.candybook.fun) they're
 *    served at the root (/api-reference -> /docs/api-reference). On the main site, /docs sends people
 *    to the docs host when NEXT_PUBLIC_DOCS_URL is set (locally it just serves /docs).
 * 2. DAO: the holder DAO lives under /dao in this app. On the DAO host (dao.candybook.fun) it's served at
 *    the root (/p/12 -> /dao/p/12). On the main site, /dao sends people to DAO_URL when it's set.
 * 3. Coming-soon mode (switched in /admin > Site, and always on until the $CANDYBOOK contract address
 *    is set): / shows the coming-soon page, other pages go to /, and the API answers 503. Docs, /admin
 *    (so an admin can sign in and switch it back) and browsers an admin turned previewing on in still
 *    get through.
 */
const docsUrl = (process.env.NEXT_PUBLIC_DOCS_URL || '').replace(/\/$/, '');
const docsHost = (() => {
  try {
    return docsUrl ? new URL(docsUrl).host : '';
  } catch {
    return '';
  }
})();

const daoUrl = (process.env.DAO_URL || '').replace(/\/$/, '');
const daoHost = (() => {
  try {
    return daoUrl ? new URL(daoUrl).host : '';
  } catch {
    return '';
  }
})();
const passThrough = (p) => p.startsWith('/_next/') || p.startsWith('/api/') || p === '/og' || p.startsWith('/og/') || ['/icon.svg', '/favicon.ico', '/llms.txt', '/openapi.json'].includes(p);

export async function proxy(request) {
  const { pathname, search } = request.nextUrl;
  const host = request.headers.get('host') || '';
  const onDocsHost = host.startsWith('docs.') || (docsHost && host === docsHost);
  const onDaoHost = host.startsWith('dao.') || (daoHost && host === daoHost);

  if (onDaoHost && !passThrough(pathname)) {
    if (pathname === '/dao' || pathname.startsWith('/dao/')) {
      const url = request.nextUrl.clone();
      url.pathname = pathname.slice(4) || '/';
      // Behind a reverse proxy nextUrl can carry the internal host, so use the DAO's public address when set.
      return NextResponse.redirect(daoUrl ? `${daoUrl}${url.pathname === '/' ? '/' : url.pathname}${search}` : url, 308);
    }
    const mode = await siteMode();
    const url = request.nextUrl.clone();
    url.pathname = mode.soon && !isPreviewing(mode.token, request.cookies.get(PREVIEW_COOKIE)?.value) ? '/coming-soon' : `/dao${pathname === '/' ? '' : pathname}`;
    return NextResponse.rewrite(url);
  }
  if ((pathname === '/dao' || pathname.startsWith('/dao/')) && daoUrl && daoHost && host !== daoHost && !/^(localhost|127\.0\.0\.1)(:|$)/.test(host)) {
    return NextResponse.redirect(`${daoUrl}${pathname.slice(4) || '/'}${search}`, 308);
  }

  if (onDocsHost) {
    // The docs' own /api pages (overview, trading, reference) are docs; the real API (/api/v1, ...) passes through.
    const docsApiPage = ['/api', '/api/trading', '/api/reference', '/api/ai'].includes(pathname);
    if (pathname.startsWith('/_next/') || (pathname.startsWith('/api/') && !docsApiPage) || ['/icon.svg', '/og', '/llms.txt', '/openapi.json'].includes(pathname)) return NextResponse.next();
    if (pathname === '/docs' || pathname.startsWith('/docs/')) {
      const url = request.nextUrl.clone();
      url.pathname = pathname.slice(5) || '/';
      return NextResponse.redirect(url, 308);
    }
    const url = request.nextUrl.clone();
    url.pathname = `/docs${pathname === '/' ? '' : pathname}`;
    return NextResponse.rewrite(url);
  }

  if ((pathname === '/docs' || pathname.startsWith('/docs/')) && docsUrl && docsHost && host !== docsHost && !/^(localhost|127\.0\.0\.1)(:|$)/.test(host)) {
    return NextResponse.redirect(`${docsUrl}${pathname.slice(5) || '/'}${search}`, 308);
  }

  const mode = await siteMode();
  const previewing = isPreviewing(mode.token, request.cookies.get(PREVIEW_COOKIE)?.value);
  if (!mode.soon || previewing) return NextResponse.next();
  if (pathname === '/') {
    const url = request.nextUrl.clone();
    url.pathname = '/coming-soon';
    return NextResponse.rewrite(url);
  }
  const open = ['/coming-soon', '/og', '/api/health', '/llms.txt', '/openapi.json', '/admin', '/api/me', '/api/discord/interactions', '/api/email/unsubscribe', '/api/client-error'];
  if (open.includes(pathname) || pathname === '/docs' || pathname.startsWith('/docs/') || pathname === '/api/admin' || pathname.startsWith('/api/admin/')) {
    return NextResponse.next();
  }
  if (pathname.startsWith('/api/')) {
    return NextResponse.json({ error: 'Coming soon' }, { status: 503 });
  }
  return NextResponse.redirect(new URL('/', request.url));
}

export const config = {
  // /api/upload/* streams large files, so it skips the proxy (which would buffer the body) and checks the gate itself.
  // Search-engine and install files (sitemap, robots, manifest, icons) skip it too, so they're always served.
  matcher: ['/((?!_next/|icon.svg|favicon.ico|apple-icon.png|icons/|manifest.webmanifest|robots.txt|sitemap.xml|indexnow.txt|api/upload/).*)'],
};
