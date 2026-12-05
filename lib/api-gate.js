import { query } from './db';
import { ApiError, cachedPlan, hashKey, limitsOf } from './api-keys';

/*
 * The public API's front door: API key, plan limits, and the auto-ban ladder.
 *
 * Limits: requests per minute (sliding over the last 60 seconds) and per UTC day, by plan.
 * Requests without a valid key are limited per IP address (10 a minute) and can't do anything but
 * get an error, so hammering without a key is abuse too.
 *
 * Auto-ban, per key and per IP: going over a limit returns 429. Carrying on regardless (more than
 * 60 refused requests within 5 minutes) is a strike:
 *   1st strike  -> blocked for 15 minutes
 *   2nd strike  -> blocked for 24 hours (within 7 days of the last one)
 *   3rd strike  -> banned until an admin lifts it
 * Strikes older than 7 days are forgotten.
 *
 * Counters live in memory (one server process) and daily usage is written to api_usage every few seconds.
 */

const NO_KEY_PER_MIN = 10;
const REFUSED_FOR_STRIKE = 60;
const STRIKE_WINDOW_MS = 5 * 60_000;
const LADDER_MS = [15 * 60_000, 24 * 3600_000];

const G = (globalThis.__cbApiGate ??= {
  minute: new Map(), // id -> timestamps (ms) of recent requests
  day: new Map(), // key id -> { day, count }
  refused: new Map(), // id -> timestamps of refused requests
  keys: new Map(), // key hash -> { at, row }
  ips: new Map(), // ip -> { at, row }
  pending: new Map(), // key id -> { requests, limited } not yet written
  lastFlush: 0,
});

const today = () => new Date().toISOString().slice(0, 10);

/**
 * The caller's IP. Behind nginx, X-Real-IP is the connecting address ($remote_addr); the last entry of
 * X-Forwarded-For is the one nginx added. Earlier entries are whatever the client sent, so they're ignored.
 */
export function clientIp(request) {
  const real = request.headers.get('x-real-ip');
  const fwd = request.headers.get('x-forwarded-for');
  const ip = real || (fwd ? fwd.split(',').pop() : '') || 'local';
  return ip.trim().slice(0, 64);
}

function slide(map, id, windowMs, now) {
  const list = (map.get(id) ?? []).filter((t) => now - t < windowMs);
  map.set(id, list);
  return list;
}

async function keyRow(secret) {
  const h = hashKey(secret);
  const hit = G.keys.get(h);
  if (hit && Date.now() - hit.at < 30_000) return hit.row;
  const [row] = await query(
    'SELECT id, user_id, name, strikes, last_strike_at, blocked_until, banned_at, ban_reason, revoked_at FROM api_keys WHERE key_hash = ?',
    [h]
  );
  G.keys.set(h, { at: Date.now(), row: row ?? null });
  return row ?? null;
}

async function ipRow(ip) {
  const hit = G.ips.get(ip);
  if (hit && Date.now() - hit.at < 30_000) return hit.row;
  const [row] = await query('SELECT ip, strikes, last_strike_at, blocked_until, banned_at, reason FROM api_ip_bans WHERE ip = ?', [ip]);
  G.ips.set(ip, { at: Date.now(), row: row ?? null });
  return row ?? null;
}

function blockedError(row, what) {
  if (row?.banned_at) throw new ApiError(`This ${what} is banned for abusing the API${row.ban_reason || row.reason ? `: ${row.ban_reason || row.reason}` : ''}. Contact Candybook.`, 403, { code: 'BANNED' });
  if (row?.blocked_until && new Date(row.blocked_until).getTime() > Date.now()) {
    const sec = Math.ceil((new Date(row.blocked_until).getTime() - Date.now()) / 1000);
    throw new ApiError(`This ${what} is blocked for ${Math.ceil(sec / 60)} more minutes for going over its rate limit again and again.`, 429, { code: 'BLOCKED', retryAfter: sec });
  }
}

/** One more strike on the ladder for a key or an IP. */
async function strike(kind, id, row) {
  const now = new Date();
  const recent = row?.last_strike_at && now.getTime() - new Date(row.last_strike_at).getTime() < 7 * 86_400_000;
  const strikes = (recent ? Number(row.strikes) : 0) + 1;
  const ban = strikes > LADDER_MS.length;
  const until = ban ? null : new Date(now.getTime() + LADDER_MS[strikes - 1]);
  const reason = 'Kept going over the rate limit';
  if (kind === 'key') {
    await query('UPDATE api_keys SET strikes = ?, last_strike_at = ?, blocked_until = ?, banned_at = ?, ban_reason = ? WHERE id = ?', [strikes, now, until, ban ? now : null, ban ? reason : null, id]);
    for (const [h, v] of G.keys) if (v.row?.id === id) G.keys.delete(h);
  } else {
    await query(
      `INSERT INTO api_ip_bans (ip, strikes, last_strike_at, blocked_until, banned_at, reason) VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE strikes = VALUES(strikes), last_strike_at = VALUES(last_strike_at), blocked_until = VALUES(blocked_until), banned_at = VALUES(banned_at), reason = VALUES(reason)`,
      [id, strikes, now, until, ban ? now : null, ban ? reason : null]
    );
    G.ips.delete(id);
  }
  G.refused.delete(`${kind}:${id}`);
  console.warn(`[api] strike ${strikes} for ${kind} ${id}${ban ? ' (banned)' : ''}`);
}

async function refuse(kind, id, row, message, retryAfter, headers) {
  const now = Date.now();
  const list = slide(G.refused, `${kind}:${id}`, STRIKE_WINDOW_MS, now);
  list.push(now);
  if (list.length > REFUSED_FOR_STRIKE) await strike(kind, id, row).catch((e) => console.error('[api] strike', e.message));
  throw new ApiError(message, 429, { code: 'RATE_LIMITED', retryAfter, headers });
}

function count(keyId, limited) {
  const p = G.pending.get(keyId) ?? { requests: 0, limited: 0 };
  if (limited) p.limited += 1;
  else p.requests += 1;
  G.pending.set(keyId, p);
}

/** Writes the in-memory request counts to api_usage (every few seconds). */
export async function flushUsage(force = false) {
  if (!force && Date.now() - G.lastFlush < 5_000) return;
  G.lastFlush = Date.now();
  // Forget counters nobody used in the last 5 minutes (keeps memory flat with many callers).
  const now = Date.now();
  for (const map of [G.minute, G.refused]) for (const [id, list] of map) if (!list.length || now - list[list.length - 1] > STRIKE_WINDOW_MS) map.delete(id);
  for (const map of [G.keys, G.ips]) for (const [id, v] of map) if (now - v.at > 60_000) map.delete(id);
  const batch = [...G.pending.entries()];
  G.pending.clear();
  const day = today();
  for (const [keyId, p] of batch) {
    await query(
      `INSERT INTO api_usage (key_id, day, requests, limited) VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE requests = requests + VALUES(requests), limited = limited + VALUES(limited)`,
      [keyId, day, p.requests, p.limited]
    ).catch(() => undefined);
    if (p.requests) await query('UPDATE api_keys SET last_used_at = UTC_TIMESTAMP() WHERE id = ?', [keyId]).catch(() => undefined);
  }
}

async function dayCount(keyId) {
  const d = today();
  const hit = G.day.get(keyId);
  if (hit?.day === d) return hit;
  const [row] = await query('SELECT requests FROM api_usage WHERE key_id = ? AND day = ?', [keyId, d]);
  const entry = { day: d, count: Number(row?.requests ?? 0) };
  G.day.set(keyId, entry);
  return entry;
}

/**
 * Checks a request. Returns { key, userId, plan, limits, headers } or throws ApiError
 * (401 no key, 403 banned / plan can't trade, 429 limited or blocked).
 */
export async function admit(request, { trade = false } = {}) {
  const ip = clientIp(request);
  const now = Date.now();
  blockedError(await ipRow(ip), 'address');

  const auth = request.headers.get('authorization') || '';
  const secret = request.headers.get('x-api-key') || (auth.startsWith('Bearer cb_') ? auth.slice(7) : '');
  const key = secret.startsWith('cb_') ? await keyRow(secret.trim()) : null;
  if (!key || key.revoked_at) {
    const list = slide(G.minute, `ip:${ip}`, 60_000, now);
    if (list.length >= NO_KEY_PER_MIN) await refuse('ip', ip, await ipRow(ip), 'Too many requests without a valid API key.', 60);
    list.push(now);
    throw new ApiError(secret ? 'This API key is not valid (or was revoked).' : 'Add your API key in the x-api-key header. Get one free at /developers.', 401, { code: 'NO_KEY' });
  }
  blockedError(key, 'API key');

  const { plan } = await cachedPlan(key.user_id);
  const limits = limitsOf(plan);
  if (trade && !limits.trade) throw new ApiError('Trading through the API needs the Builder or Pro plan.', 403, { code: 'PLAN' });

  const minute = slide(G.minute, `key:${key.id}`, 60_000, now);
  const day = await dayCount(key.id);
  const resetSec = minute.length ? Math.ceil((minute[0] + 60_000 - now) / 1000) : 60;
  const headers = {
    'X-RateLimit-Limit': String(limits.perMin),
    'X-RateLimit-Remaining': String(Math.max(0, limits.perMin - minute.length - 1)),
    'X-RateLimit-Reset': String(resetSec),
    'X-RateLimit-Daily-Limit': String(limits.perDay),
    'X-RateLimit-Daily-Remaining': String(Math.max(0, limits.perDay - day.count - 1)),
    'X-Plan': plan,
  };
  if (minute.length >= limits.perMin) {
    count(key.id, true);
    await refuse('key', key.id, key, `Rate limit: ${limits.perMin} requests a minute on the ${plan} plan.`, resetSec, headers);
  }
  if (day.count >= limits.perDay) {
    count(key.id, true);
    const midnight = new Date();
    midnight.setUTCHours(24, 0, 0, 0);
    await refuse('key', key.id, key, `Daily limit: ${limits.perDay.toLocaleString('en-US')} requests on the ${plan} plan. It resets at 00:00 UTC.`, Math.ceil((midnight - now) / 1000), headers);
  }
  minute.push(now);
  day.count += 1;
  count(key.id, false);
  flushUsage().catch(() => undefined);
  return { key, userId: key.user_id, plan, limits, headers };
}

// ── admin ──

export async function bans() {
  const [keys, ips] = await Promise.all([
    query(
      `SELECT k.id, k.name, k.prefix, k.strikes, k.blocked_until, k.banned_at, k.ban_reason, u.wallet_address
       FROM api_keys k JOIN users u ON u.id = k.user_id
       WHERE k.banned_at IS NOT NULL OR k.blocked_until > UTC_TIMESTAMP() ORDER BY COALESCE(k.banned_at, k.blocked_until) DESC LIMIT 100`
    ),
    query('SELECT ip, strikes, blocked_until, banned_at, reason FROM api_ip_bans WHERE banned_at IS NOT NULL OR blocked_until > UTC_TIMESTAMP() ORDER BY updated_at DESC LIMIT 100'),
  ]);
  return {
    keys: keys.map((k) => ({ id: k.id, name: k.name, prefix: k.prefix, wallet: k.wallet_address, strikes: k.strikes, blockedUntil: k.blocked_until, bannedAt: k.banned_at, reason: k.ban_reason })),
    ips: ips.map((r) => ({ ip: r.ip, strikes: r.strikes, blockedUntil: r.blocked_until, bannedAt: r.banned_at, reason: r.reason })),
  };
}

/** Lifts a ban or block (and clears the strikes). `target` is a key id or an IP. */
export async function unban(kind, target) {
  if (kind === 'key') {
    await query('UPDATE api_keys SET strikes = 0, blocked_until = NULL, banned_at = NULL, ban_reason = NULL WHERE id = ?', [target]);
    G.keys.clear();
  } else {
    await query('DELETE FROM api_ip_bans WHERE ip = ?', [target]);
    G.ips.delete(target);
  }
  G.refused.delete(`${kind}:${target}`);
}

/** Bans a key or an IP by hand. */
export async function ban(kind, target, reason) {
  const why = String(reason || 'Banned by an admin').slice(0, 300);
  if (kind === 'key') {
    await query('UPDATE api_keys SET banned_at = UTC_TIMESTAMP(), ban_reason = ? WHERE id = ?', [why, target]);
    G.keys.clear();
  } else {
    await query(
      `INSERT INTO api_ip_bans (ip, strikes, banned_at, reason) VALUES (?, 3, UTC_TIMESTAMP(), ?)
       ON DUPLICATE KEY UPDATE banned_at = UTC_TIMESTAMP(), reason = VALUES(reason)`,
      [target, why]
    );
    G.ips.delete(target);
  }
}
