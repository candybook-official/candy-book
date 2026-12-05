import { openapi } from '../../lib/api-spec';

export const dynamic = 'force-dynamic';

// /openapi.json: OpenAPI 3.1 spec of the public API (for code generators, Postman and AI tools).
export function GET(request) {
  const site = (process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin).replace(/\/$/, '');
  return Response.json(openapi(site), { headers: { 'Cache-Control': 'public, max-age=300', 'Access-Control-Allow-Origin': '*' } });
}
