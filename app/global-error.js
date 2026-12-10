'use client';

import './globals.css';
import { useEffect } from 'react';
import ErrorScreen from '../components/ErrorScreen';

// Used when the whole app fails (even the root layout), so it brings its own <html>, theme and fonts.
const themeScript = `(function(){try{var t=localStorage.getItem('theme');if(t!=='light'&&t!=='dark'){t='light'}document.documentElement.dataset.theme=t}catch(e){document.documentElement.dataset.theme='light'}})();`;

export default function GlobalError({ error, reset }) {
  useEffect(() => {
    console.error(error);
    // Tell the team about errors in the browser (ones with a digest came from the server, which reports them itself).
    if (error?.digest) return;
    try {
      fetch('/api/client-error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: error?.message, stack: error?.stack, digest: error?.digest, page: window.location.href }),
        keepalive: true,
      }).catch(() => undefined);
    } catch {
      // nothing to do
    }
  }, [error]);
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head>
        <title>Something went wrong · Candybook</title>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600;700&family=Inter:wght@400;500;600&display=swap" />
      </head>
      <body>
        <ErrorScreen
          code="500"
          title="Candybook hit a sticky spot"
          text="Something went wrong on our side. Try again in a moment."
          digest={error?.digest}
          actions={[
            { label: 'Try again', onClick: () => reset(), primary: true },
            { label: 'Back home', href: '/' },
          ]}
        />
      </body>
    </html>
  );
}
