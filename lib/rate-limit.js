// Simple in-memory rate limit (one server process). Default: 20 requests per minute per key.
const buckets = (globalThis.__cbRate ??= new Map());
let lastSweep = Date.now();

/** Drops finished windows now and then, so keys (signed-out visitors' IPs) don't pile up forever. */
function sweep(now) {
  if (now - lastSweep < 60_000 || buckets.size < 5_000) return;
  lastSweep = now;
  for (const [id, b] of buckets) if (now - b.start > b.windowMs) buckets.delete(id);
}

export function limit(scope, key, max = 20, windowMs = 60_000) {
  const id = `${scope}:${key}`;
  const now = Date.now();
  sweep(now);
  const b = buckets.get(id);
  if (!b || now - b.start > windowMs) {
    buckets.set(id, { start: now, count: 1, windowMs });
    return { ok: true };
  }
  b.count += 1;
  if (b.count > max) return { ok: false, retryAfterSec: Math.ceil((b.start + windowMs - now) / 1000) };
  return { ok: true };
}

/** The visitor's IP (nginx in front sets X-Real-IP; otherwise the address it appended last). */
export function ipOf(request) {
  const real = request.headers.get('x-real-ip');
  const fwd = request.headers.get('x-forwarded-for');
  return ((real || (fwd ? fwd.split(',').pop() : '') || 'local').trim() || 'local').slice(0, 64);
}

// Signed-out requests: every IP gets this many requests a minute across the whole site (pages poll a
// few endpoints, and people on one mobile network can share an IP, so it's generous)...
const IP_ALL_MAX = 900;
// ...and this many a minute per route group, unless the route sets its own (tighter for heavy ones).
const IP_ROUTE_MAX = 300;

/**
 * Rate limit for a request by IP: the site-wide cap plus the route's own. Returns null when it may go
 * ahead, or a 429 response.
 */
export function limitIp(request, scope = 'pub', max = IP_ROUTE_MAX) {
  const ip = ipOf(request);
  const all = limit('ip-all', ip, IP_ALL_MAX);
  if (!all.ok) return tooMany(all);
  const one = limit(`ip-${scope}`, ip, max);
  return one.ok ? null : tooMany(one);
}

export function tooMany(rl) {
  return Response.json(
    { error: 'Too many tries. Wait a moment and try again.' },
    { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec ?? 60) } }
  );
}
