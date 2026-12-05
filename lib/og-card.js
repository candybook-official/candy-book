import { ImageResponse } from 'next/og';

// Shared drawing for link-preview cards (1200×630): the candy-stripe frame, wordmark and fonts.

export const OG_SIZE = { width: 1200, height: 630 };

let fontPromise = null;
/** Fredoka Bold for the cards (fetched once); falls back to the default font if it can't be loaded. */
function fredoka() {
  if (!fontPromise) {
    fontPromise = (async () => {
      const css = await (await fetch('https://fonts.googleapis.com/css2?family=Fredoka:wght@700', { signal: AbortSignal.timeout(4000) })).text();
      const url = /src:\s*url\((https:[^)]+)\)/.exec(css)?.[1];
      if (!url) throw new Error('no font url');
      return (await fetch(url, { signal: AbortSignal.timeout(4000) })).arrayBuffer();
    })().catch(() => {
      fontPromise = null;
      return null;
    });
  }
  return fontPromise;
}

const STRIPE = 'repeating-linear-gradient(-45deg, #FF8FC2 0px, #FF8FC2 18px, #FFF6EE 18px, #FFF6EE 36px, #B9A6FF 36px, #B9A6FF 54px, #FFF6EE 54px, #FFF6EE 72px, #7FE3C4 72px, #7FE3C4 90px, #FFF6EE 90px, #FFF6EE 108px)';

export function Candy({ size = 140 }) {
  return (
    <svg width={size} height={(size * 120) / 200} viewBox="0 0 200 120">
      <path d="M56 46 L20 26 Q10 60 20 94 L56 74 Z" fill="#B9A6FF" stroke="#3A2140" strokeWidth="6" strokeLinejoin="round" />
      <path d="M144 46 L180 26 Q190 60 180 94 L144 74 Z" fill="#B9A6FF" stroke="#3A2140" strokeWidth="6" strokeLinejoin="round" />
      <rect x="52" y="22" width="96" height="76" rx="14" fill="#FF8FC2" stroke="#3A2140" strokeWidth="6" />
      <path d="M78 98 L102 22 M102 98 L126 22" stroke="#FFD3E6" strokeWidth="10" />
      <rect x="52" y="22" width="96" height="76" rx="14" fill="none" stroke="#3A2140" strokeWidth="6" />
    </svg>
  );
}

export function Wordmark({ size = 64 }) {
  return (
    <div style={{ display: 'flex', fontSize: size, fontWeight: 700, letterSpacing: -1, color: '#3A2140' }}>
      candy<span style={{ color: '#E2559A' }}>book</span>
    </div>
  );
}

/** Wraps a card's content in the cream background with candy stripes top and bottom. */
export async function ogCard(children) {
  const font = await fredoka();
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: '#FFF6EE', fontFamily: font ? 'Fredoka' : 'sans-serif', color: '#3A2140' }}>
        <div style={{ height: 26, background: STRIPE, borderBottom: '5px solid #3A2140' }} />
        <div style={{ flex: 1, display: 'flex', position: 'relative' }}>{children}</div>
        <div style={{ height: 26, background: STRIPE, borderTop: '5px solid #3A2140' }} />
      </div>
    ),
    { ...OG_SIZE, fonts: font ? [{ name: 'Fredoka', data: font, weight: 700, style: 'normal' }] : undefined, headers: { 'Cache-Control': 'public, max-age=600, s-maxage=3600' } }
  );
}
