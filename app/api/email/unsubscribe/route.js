import { limitIp } from '../../../../lib/rate-limit';
import { unsubscribe } from '../../../../lib/email';

export const dynamic = 'force-dynamic';

const site = (process.env.NEXT_PUBLIC_SITE_URL || '').replace(/\/+$/, '') || '/';

const page = (title, text) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title} · Candybook</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#FFF5FA;font-family:Inter,Arial,sans-serif;color:#2B1B30;padding:20px;box-sizing:border-box}
.card{max-width:440px;width:100%;box-sizing:border-box;background:#fff;border:1px solid #F3D6E6;border-radius:20px;padding:28px;text-align:center;box-shadow:0 10px 30px rgba(255,79,163,.12)}
h1{font-size:22px;margin:0 0 10px}p{margin:0 0 20px;line-height:1.5;color:#6B5470}
a{display:inline-block;background:#FF4FA3;color:#fff;text-decoration:none;font-weight:600;padding:11px 20px;border-radius:999px}</style></head>
<body><div class="card"><div style="font-size:34px">🍬</div><h1>${title}</h1><p>${text}</p><a href="${site}">Back to Candybook</a></div></body></html>`,
    { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
  );

async function handle(request) {
  const blocked = limitIp(request, 'unsub', 30);
  if (blocked) return blocked;
  const sp = new URL(request.url).searchParams;
  try {
    await unsubscribe(sp.get('u'), sp.get('t'));
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

/** The link in every email: stops all notification emails, no sign-in needed. */
export async function GET(request) {
  const r = await handle(request);
  if (r instanceof Response) return r;
  return r.ok
    ? page("You won't get emails anymore", 'All Candybook notification emails are off. You can turn them back on any time from the bell on the site.')
    : page('That link is not valid', 'It may be cut off. Open the bell on Candybook to change your emails there.');
}

/** One-click unsubscribe from mail apps (List-Unsubscribe-Post). */
export async function POST(request) {
  const r = await handle(request);
  if (r instanceof Response) return r;
  return new Response(null, { status: r.ok ? 200 : 400 });
}
