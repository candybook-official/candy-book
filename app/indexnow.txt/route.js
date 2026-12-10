import { indexNowKey } from '../../lib/indexnow';

export const dynamic = 'force-dynamic';

/** The IndexNow key, so search engines can check the pages we send them are ours. */
export async function GET() {
  return new Response(await indexNowKey(), { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
}
