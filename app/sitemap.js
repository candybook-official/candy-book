import { query } from '../lib/db';
import { DOCS } from '../components/docs/pages';

/*
 * /sitemap.xml: every public page search engines should know about. Main pages, every launched
 * collection, its minted NFTs, creators' profiles and raffles. Built at most every 10 minutes.
 */

export const dynamic = 'force-dynamic';

const site = (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const docsOnOwnHost = Boolean(process.env.NEXT_PUBLIC_DOCS_URL);
const MAX_URLS = 45_000; // one sitemap holds up to 50,000
const CACHE_MS = 10 * 60_000;
const cache = (globalThis.__cbSitemap ??= { at: 0, list: null });

const STATIC = [
  ['/', 'daily', 1],
  ['/collections', 'hourly', 0.9],
  ['/market', 'hourly', 0.9],
  ['/raffles', 'hourly', 0.8],
  ['/upcoming', 'hourly', 0.7],
  ['/leaderboard', 'daily', 0.6],
  ['/burn', 'daily', 0.6],
  ['/ai', 'weekly', 0.7],
  ['/create', 'monthly', 0.6],
  ['/developers', 'monthly', 0.5],
  ['/discord', 'monthly', 0.5],
  ['/projects/add', 'monthly', 0.4],
  ['/dao', 'daily', 0.5],
  ['/terms', 'yearly', 0.2],
  ['/privacy', 'yearly', 0.2],
];

async function build() {
  const now = new Date();
  const out = STATIC.map(([path, changeFrequency, priority]) => ({ url: `${site}${path === '/' ? '' : path}` || site, lastModified: now, changeFrequency, priority }));
  if (!docsOnOwnHost) {
    for (const d of DOCS) out.push({ url: `${site}/docs${d.slug ? `/${d.slug}` : ''}`, lastModified: now, changeFrequency: 'monthly', priority: 0.4 });
  }
  const safe = async (sql, args = []) => query(sql, args).catch(() => []);
  const cols = await safe(
    `SELECT id, slug, creator_wallet, updated_at FROM collections
     WHERE status IN ('LIVE', 'ENDING', 'CLOSED', 'EXTERNAL') AND suspended = 0 ORDER BY updated_at DESC LIMIT 5000`
  );
  for (const c of cols) out.push({ url: `${site}/c/${c.slug}`, lastModified: c.updated_at, changeFrequency: 'daily', priority: 0.8 });
  for (const w of new Set(cols.map((c) => c.creator_wallet).filter(Boolean))) out.push({ url: `${site}/u/${w}`, changeFrequency: 'weekly', priority: 0.4 });
  const raffles = await safe(`SELECT id, created_at FROM raffles WHERE hidden = 0 AND status NOT IN ('PENDING', 'FAILED') ORDER BY created_at DESC LIMIT 2000`);
  for (const r of raffles) out.push({ url: `${site}/raffles/${r.id}`, lastModified: r.created_at, changeFrequency: 'daily', priority: 0.6 });
  const room = MAX_URLS - out.length;
  if (room > 0 && cols.length) {
    const nfts = await safe(
      `SELECT m.asset, m.confirmed_at FROM mints m JOIN collections c ON c.id = m.collection_id
       WHERE m.status = 'CONFIRMED' AND m.asset IS NOT NULL AND m.asset <> '' AND c.suspended = 0 AND c.status IN ('LIVE', 'ENDING', 'CLOSED')
       ORDER BY m.confirmed_at DESC LIMIT ${room}`
    );
    for (const n of nfts) out.push({ url: `${site}/nft/${n.asset}`, lastModified: n.confirmed_at, changeFrequency: 'weekly', priority: 0.3 });
  }
  return out;
}

export default async function sitemap() {
  if (cache.list && Date.now() - cache.at < CACHE_MS) return cache.list;
  cache.list = await build();
  cache.at = Date.now();
  return cache.list;
}
