const site = (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000').replace(/\/+$/, '');

// /robots.txt: public pages are open to search engines; accounts, admin and the API are not.
export default function robots() {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/admin', '/api/', '/dashboard', '/wallet', '/watchlist', '/embed/', '/ai/collections/', '/discord/setup', '/discord/verify', '/raffles/new', '/projects/claim/', '/dao/new', '/dao/me'],
      },
    ],
    sitemap: `${site}/sitemap.xml`,
  };
}
