import { ApiError } from '../../../../lib/api-keys';
import { admit } from '../../../../lib/api-gate';
import { match } from '../../../../lib/api-v1';
import { CollectionError } from '../../../../lib/collections';
import { MarketError } from '../../../../lib/market';
import { PoolError } from '../../../../lib/pool';
import { MintError } from '../../../../lib/mint';
import { NftError } from '../../../../lib/nfts';
import { DasError } from '../../../../lib/das';
import { reportError } from '../../../../lib/ops';

export const dynamic = 'force-dynamic';

// Candybook public API v1: https://<site>/api/v1/... (routes in lib/api-v1.js, docs at docs.candybook.fun/api).

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'x-api-key, authorization, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Expose-Headers': 'X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, X-RateLimit-Daily-Limit, X-RateLimit-Daily-Remaining, X-Plan, Retry-After',
};

const KNOWN = [CollectionError, MarketError, PoolError, MintError, NftError, DasError];

function send(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS, ...headers },
  });
}

async function handle(request, ctx) {
  const { path = [] } = (await ctx.params) ?? {};
  const found = match(request.method, `/${path.join('/')}`);
  let gate = null;
  try {
    gate = await admit(request, { trade: Boolean(found?.route.trade) });
    if (!found) throw new ApiError('No such endpoint. See the API docs.', 404, { code: 'NOT_FOUND' });
    let body = {};
    if (request.method === 'POST') {
      const text = await request.text();
      if (text.length > 64_000) throw new ApiError('Request body too large', 413);
      try {
        body = text ? JSON.parse(text) : {};
      } catch {
        throw new ApiError('Body must be JSON');
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError('Body must be a JSON object');
    }
    const url = new URL(request.url);
    const data = await found.route.run({ params: found.params, query: url.searchParams, body, userId: gate.userId, plan: gate.plan });
    return send(data, 200, gate.headers);
  } catch (e) {
    const headers = { ...(gate?.headers ?? {}), ...(e.extra?.headers ?? {}) };
    if (e.extra?.retryAfter) headers['Retry-After'] = String(e.extra.retryAfter);
    if (e instanceof ApiError) return send({ error: e.message, code: e.extra?.code ?? (e.status === 404 ? 'NOT_FOUND' : 'BAD_REQUEST') }, e.status, headers);
    if (KNOWN.some((K) => e instanceof K)) return send({ error: e.message, code: 'BAD_REQUEST' }, 400, headers);
    console.error(`[api v1] ${request.method} /${path.join('/')}`, e);
    reportError(e, { path: `${request.method} /api/v1/${path.join('/')}` });
    return send({ error: 'Something went wrong on our side. Try again.', code: 'SERVER_ERROR' }, 500, headers);
  }
}

export const GET = handle;
export const POST = handle;
export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
