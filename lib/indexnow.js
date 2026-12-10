import { randomBytes } from 'node:crypto';
import { query } from './db';

/*
 * IndexNow: tells Bing (and Yandex, Seznam…) about new pages right away, instead of waiting for them to
 * crawl the sitemap. New collections, raffles and the pages that list them are sent every few minutes.
 * The key is made once and kept in settings; it's served at /indexnow.txt so they can check it's ours.
 */

const site = (process.env.NEXT_PUBLIC_SITE_URL || '').replace(/\/+$/, '');

export async function indexNowKey() {
  const [row] = await query("SELECT v FROM settings WHERE k = 'indexnow_key'");
  if (row?.v) return row.v;
  const key = randomBytes(16).toString('hex');
  await query("INSERT INTO settings (k, v) VALUES ('indexnow_key', ?) ON DUPLICATE KEY UPDATE v = IF(v = '' OR v IS NULL, VALUES(v), v)", [key]);
  const [again] = await query("SELECT v FROM settings WHERE k = 'indexnow_key'");
  return again?.v ?? key;
}

/** Worker: sends the pages that are new since the last run (only on the live https site). */
export async function runIndexNow() {
  if (!/^https:\/\//.test(site) || process.env.INDEXNOW === 'off') return;
  const [last] = await query("SELECT v FROM settings WHERE k = 'indexnow_at'");
  const since = last?.v ? new Date(last.v) : new Date(Date.now() - 24 * 3600_000);
  const now = new Date();
  const [cols, raffles] = await Promise.all([
    query("SELECT slug FROM collections WHERE status IN ('LIVE', 'EXTERNAL') AND suspended = 0 AND COALESCE(live_at, created_at) > ? LIMIT 500", [since]),
    query("SELECT id FROM raffles WHERE hidden = 0 AND status NOT IN ('PENDING', 'FAILED') AND created_at > ? LIMIT 500", [since]),
  ]);
  const urls = [...cols.map((c) => `${site}/c/${c.slug}`), ...raffles.map((r) => `${site}/raffles/${r.id}`)];
  if (urls.length) {
    if (cols.length) urls.push(`${site}/`, `${site}/collections`);
    if (raffles.length) urls.push(`${site}/raffles`);
    const key = await indexNowKey();
    const res = await fetch('https://api.indexnow.org/indexnow', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ host: new URL(site).host, key, keyLocation: `${site}/indexnow.txt`, urlList: [...new Set(urls)] }),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    // 200 / 202: accepted. Anything else: try the same pages again next time.
    if (!res || (res.status !== 200 && res.status !== 202)) return;
  }
  await query("INSERT INTO settings (k, v) VALUES ('indexnow_at', ?) ON DUPLICATE KEY UPDATE v = VALUES(v)", [now.toISOString()]);
}
