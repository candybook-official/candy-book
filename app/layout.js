import './globals.css';
import Providers from '../components/Providers';
import CandyCelebration from '../components/CandyCelebration';
import { pageMeta } from '../lib/meta';
import { publicRuntime } from '../lib/config';

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';

// Umami Cloud analytics (privacy-friendly, no cookies): on when the website ID is set in .env.local.
const umamiId = process.env.UMAMI_WEBSITE_ID || process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID || '';
const umamiSrc = process.env.UMAMI_SCRIPT_URL || 'https://cloud.umami.is/script.js';
const umamiDomains = process.env.UMAMI_DOMAINS || '';

// Every page is rendered per request, so settings changed from /admin (token address, ticker, links)
// show up after a restart without a rebuild.
export const dynamic = 'force-dynamic';

// Link previews: every page gets a title, description and card image (see lib/meta.js).
export const metadata = {
  metadataBase: new URL(siteUrl),
  ...pageMeta(),
  // Installed to the home screen (see app/manifest.js): opens full screen, named Candybook.
  appleWebApp: { capable: true, title: 'Candybook', statusBarStyle: 'default' },
};

export const viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#FFF6EE' },
    { media: '(prefers-color-scheme: dark)', color: '#2A1830' },
  ],
};

// Sets the theme before first paint: the visitor's saved choice, otherwise light.
const themeScript = `(function(){try{var t=localStorage.getItem('theme');if(t!=='light'&&t!=='dark'){t='light'}document.documentElement.dataset.theme=t}catch(e){document.documentElement.dataset.theme='light'}})();`;

export default function RootLayout({ children }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <script dangerouslySetInnerHTML={{ __html: `window.__CB=${JSON.stringify(publicRuntime()).replace(/</g, '\\u003c')}` }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600;700&family=Inter:wght@400;500;600&display=swap"
        />
        {umamiId && <script defer src={umamiSrc} data-website-id={umamiId} {...(umamiDomains ? { 'data-domains': umamiDomains } : {})} />}
      </head>
      <body>
        <Providers>{children}</Providers>
        <CandyCelebration />
      </body>
    </html>
  );
}
