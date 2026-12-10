// The web app manifest (/manifest.webmanifest): lets people install Candybook to their home screen,
// and is what an Android app wrapper (the Solana dApp Store app for Seeker) is built from.
export default function manifest() {
  return {
    name: 'Candybook',
    short_name: 'Candybook',
    description: 'The sweetest NFT launchpad on Solana. Launch, mint and trade NFT collections, every payment in $CANDYBOOK.',
    id: '/',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#FFF6EE',
    theme_color: '#FFF6EE',
    categories: ['finance', 'entertainment', 'shopping'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'Explore collections', url: '/', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
      { name: 'Marketplace', url: '/market', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
      { name: 'Raffles', url: '/raffles', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
      { name: 'Watchlist', url: '/wallet?view=watchlist', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
    ],
  };
}
