// Simple in-memory rate limit (one server process). Default: 20 requests per minute per key.
const buckets = (globalThis.__cbRate ??= new Map());

export function limit(scope, key, max = 20, windowMs = 60_000) {
  const id = `${scope}:${key}`;
  const now = Date.now();
  const b = buckets.get(id);
  if (!b || now - b.start > windowMs) {
    buckets.set(id, { start: now, count: 1 });
    return { ok: true };
  }
  b.count += 1;
  if (b.count > max) return { ok: false, retryAfterSec: Math.ceil((b.start + windowMs - now) / 1000) };
  return { ok: true };
}

export function tooMany(rl) {
  return Response.json(
    { error: 'Too many tries. Wait a moment and try again.' },
    { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec ?? 60) } }
  );
}
