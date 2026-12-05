import './globals.css';
import Providers from '../components/Providers';
import { pageMeta } from '../lib/meta';

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';

// Link previews: every page gets a title, description and card image (see lib/meta.js).
export const metadata = {
  metadataBase: new URL(siteUrl),
  ...pageMeta(),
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
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600;700&family=Inter:wght@400;500;600&display=swap"
        />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
