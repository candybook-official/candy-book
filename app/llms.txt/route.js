import { llmsText } from '../../lib/api-spec';

export const dynamic = 'force-dynamic';

// /llms.txt: the whole API in one plain-text file, for AI assistants (paste the link into ChatGPT, Claude, Cursor...).
export function GET(request) {
  const site = (process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin).replace(/\/$/, '');
  return new Response(llmsText(site), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'Access-Control-Allow-Origin': '*' },
  });
}
