import { getBySlug } from '../../../../lib/collections';
import { Wordmark, ogCard } from '../../../../lib/og-card';
import { siteUrl } from '../../../../lib/meta';

const SHOWN = ['LIVE', 'ENDING', 'CLOSED', 'EXTERNAL']; // EXTERNAL: third-party collections on the marketplace
const abs = (u) => (!u ? null : /^https?:\/\//i.test(u) ? u : `${siteUrl}${u}`);

/** The image URL if it loads within a couple of seconds, else null (the card is drawn without it). */
async function reachable(url) {
  if (!url) return null;
  try {
    const r = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(2500) });
    return r.ok ? url : null;
  } catch {
    return null;
  }
}

/** GET /og/c/:slug : a collection's link preview — banner, cover, name, price and progress. */
export async function GET(_req, { params }) {
  const { slug } = await params;
  const c = await getBySlug(slug).catch(() => null);
  if (!c || !SHOWN.includes(c.status)) return Response.redirect(`${siteUrl}/og`, 302);
  const [banner, cover] = await Promise.all([reachable(abs(c.banner_url)), reachable(abs(c.image_url))]);
  const pct = c.supply ? Math.min(100, Math.round((c.minted / c.supply) * 100)) : 0;
  const external = c.status === 'EXTERNAL';
  const state = external ? 'On the marketplace' : c.supply && c.minted >= c.supply ? 'Sold out' : c.status === 'LIVE' ? 'Minting now' : 'Mint ended';
  const price = c.price_cents ? `$${(c.price_cents / 100).toFixed(2)}` : 'Free';
  try {
    return await ogCard(
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
        <div style={{ height: 250, display: 'flex', background: 'linear-gradient(120deg, #FFD3E6, #D9C8FF 50%, #BDF2E1)', overflow: 'hidden' }}>
          {banner && <img src={banner} width={1200} height={250} style={{ objectFit: 'cover' }} />}
        </div>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 36, padding: '0 56px', marginTop: -90 }}>
          {cover && <img src={cover} width={230} height={230} style={{ borderRadius: 40, border: '8px solid #3A2140', objectFit: 'cover', background: '#fff' }} />}
          <div style={{ display: 'flex', flexDirection: 'column', marginTop: 104, gap: 10, flex: 1 }}>
            <div style={{ fontSize: 64, lineHeight: 1.05, maxWidth: 820 }}>{c.name.slice(0, 32)}</div>
            <div style={{ display: 'flex', gap: 14, fontSize: 30 }}>
              <span style={{ padding: '4px 18px', borderRadius: 999, background: c.status === 'LIVE' ? '#7FE3C4' : '#FFE27A', border: '4px solid #3A2140' }}>{state}</span>
              {!external && <span style={{ padding: '4px 18px', borderRadius: 999, background: '#fff', border: '4px solid #3A2140' }}>{price}</span>}
              {!external && (
                <span style={{ padding: '4px 18px', borderRadius: 999, background: '#fff', border: '4px solid #3A2140' }}>
                  {c.minted.toLocaleString('en-US')} / {c.supply.toLocaleString('en-US')} · {pct}%
                </span>
              )}
            </div>
          </div>
        </div>
        <div style={{ position: 'absolute', right: 56, bottom: 22, display: 'flex' }}>
          <Wordmark size={44} />
        </div>
      </div>
    );
  } catch {
    return Response.redirect(`${siteUrl}/og`, 302);
  }
}
