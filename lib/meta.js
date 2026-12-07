// Link previews (Open Graph + X cards) for every page.

export const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000').replace(/\/+$/, '');

const TAGLINE = 'The sweetest NFT launchpad on Solana';
const DEFAULT_DESC = 'Launch, mint and trade NFT collections on Solana. Every payment in $CANDYBOOK.';

function xHandle() {
  const m = /x\.com\/([A-Za-z0-9_]{1,15})/i.exec(process.env['X_URL'] || process.env['NEXT_PUBLIC_X_URL'] || '');
  return m ? `@${m[1]}` : undefined;
}

const abs = (u) => (!u ? null : /^https?:\/\//i.test(u) ? u : `${siteUrl}${u.startsWith('/') ? '' : '/'}${u}`);

/**
 * Metadata for one page. `image` defaults to the Candybook card (/og); pass a page's own picture
 * (a collection card, an NFT's art) for a richer preview.
 */
export function pageMeta({ title, description = DEFAULT_DESC, path = '/', image, noindex = false, site = null, fullTitle = null } = {}) {
  const full = fullTitle || (title ? `${title} · Candybook` : `Candybook — ${TAGLINE.toLowerCase()}`);
  const img = abs(image) || `${siteUrl}/og`;
  // Pages on another host (the DAO subdomain) pass `site` so their links point there.
  if (site) path = `${site.replace(/\/+$/, '')}${path === '/' ? '' : path}`;
  const clean = String(description || DEFAULT_DESC).replace(/\s+/g, ' ').trim();
  const desc = clean.length <= 200 ? clean : `${clean.slice(0, clean.lastIndexOf(' ', 196) > 120 ? clean.lastIndexOf(' ', 196) : 196)}…`;
  return {
    title: full,
    description: desc,
    alternates: { canonical: path },
    openGraph: {
      title: full,
      description: desc,
      url: path,
      siteName: site ? 'Candybook DAO' : 'Candybook',
      type: 'website',
      images: [{ url: img, width: 1200, height: 630, alt: title || 'Candybook' }],
    },
    twitter: {
      card: 'summary_large_image',
      title: full,
      description: desc,
      images: [img],
      site: xHandle(),
    },
    ...(noindex ? { robots: { index: false, follow: false } } : {}),
  };
}
