import { publicRaffle } from '../../../../lib/raffles';
import { Candy, Wordmark, ogCard } from '../../../../lib/og-card';
import { siteUrl } from '../../../../lib/meta';

const abs = (u) => (!u ? null : /^https?:\/\//i.test(u) ? u : `${siteUrl}${u}`);

async function reachable(url) {
  if (!url) return null;
  try {
    const r = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(2500) });
    return r.ok ? url : null;
  } catch {
    return null;
  }
}

const pill = (bg) => ({ padding: '4px 18px', borderRadius: 999, background: bg, border: '4px solid #3A2140' });

/** GET /og/raffle/:id : a raffle's link preview — prize image, title, ticket price and tickets sold. */
export async function GET(_req, { params }) {
  const { id } = await params;
  const r = await publicRaffle(id).catch(() => null);
  if (!r) return Response.redirect(`${siteUrl}/og`, 302);
  const img = await reachable(abs(r.image));
  const live = r.phase === 'live';
  try {
    return await ogCard(
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 48, padding: '0 64px' }}>
        <div style={{ width: 400, height: 400, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 48, border: '8px solid #3A2140', background: 'linear-gradient(140deg, #FFD3E6, #D9C8FF 55%, #BDF2E1)', overflow: 'hidden' }}>
          {img ? <img src={img} width={400} height={400} style={{ objectFit: 'cover' }} /> : <Candy size={240} />}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18, flex: 1 }}>
          <div style={{ display: 'flex', fontSize: 30 }}>
            <span style={pill(live ? '#7FE3C4' : '#FFE27A')}>{live ? 'Raffle live' : 'Raffle ended'}</span>
          </div>
          <div style={{ fontSize: 60, lineHeight: 1.05 }}>{r.title.slice(0, 40)}</div>
          <div style={{ fontSize: 34 }}>{r.prize.slice(0, 40)}</div>
          <div style={{ display: 'flex', gap: 14, fontSize: 30 }}>
            <span style={pill('#fff')}>${r.ticketUsd.toFixed(2)} a ticket</span>
            <span style={pill('#fff')}>
              {r.sold.toLocaleString('en-US')} / {r.maxTickets.toLocaleString('en-US')} sold
            </span>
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
