import { query } from './db';
import { CollectionError, getBySlug, getOwnedCollection, getPhases } from './collections';
import { notify } from './notifications';

/*
 * Creator tools on the dashboard: analytics (holders, secondary sales, royalties, mint speed),
 * announcements to holders (their bells), and building an allowlist from another collection's holders
 * or the DAO's latest snapshot.
 */

// ── holders (shared) ──

const HOLDERS_MS = 10 * 60_000;
const holdersCache = (globalThis.__cbHolders ??= new Map());

/**
 * Who holds a collection's NFTs: [{ wallet, count }], biggest first. NFTs listed on the marketplace
 * count for their seller (the marketplace only holds them); ones in the pool count as "pool".
 */
export async function holdersOf(c) {
  if (!c.collection_address) return [];
  const hit = holdersCache.get(c.id);
  if (hit && Date.now() - hit.at < HOLDERS_MS) return hit.list;
  const { collectionHolders } = await import('./das');
  const raw = await collectionHolders(c.collection_address);
  let market = '';
  let pool = '';
  try {
    market = (await import('./market')).marketPublicKey().toBase58();
  } catch {
    // no market key configured
  }
  try {
    pool = (await import('./pool')).poolPublicKey().toBase58();
  } catch {
    // no pool key configured
  }
  const counts = new Map();
  for (const h of raw) if (h.wallet !== market) counts.set(h.wallet === pool ? 'pool' : h.wallet, (counts.get(h.wallet === pool ? 'pool' : h.wallet) ?? 0) + h.count);
  if (market && raw.some((h) => h.wallet === market)) {
    const sellers = await query("SELECT seller_wallet, COUNT(*) AS n FROM market_listings WHERE collection_id = ? AND status = 'ACTIVE' GROUP BY seller_wallet", [c.id]);
    for (const s of sellers) counts.set(s.seller_wallet, (counts.get(s.seller_wallet) ?? 0) + Number(s.n));
  }
  const list = [...counts].map(([wallet, count]) => ({ wallet, count })).sort((a, b) => b.count - a.count);
  if (holdersCache.size > 300) holdersCache.clear();
  holdersCache.set(c.id, { at: Date.now(), list });
  return list;
}

// ── analytics ──

const BUCKETS = [
  [1, 1, '1 NFT'],
  [2, 5, '2–5'],
  [6, 10, '6–10'],
  [11, 25, '11–25'],
  [26, Infinity, '26+'],
];

export async function creatorAnalytics(user, collectionId) {
  const c = await getOwnedCollection(user, collectionId);
  const [holders, sales, daily, mintStats, firstDay] = await Promise.all([
    holdersOf(c).catch(() => null),
    query(
      `SELECT COUNT(*) AS n, COALESCE(SUM(usd_cents), 0) AS usd, COALESCE(SUM(royalty_raw), 0) AS royalty,
         COALESCE(SUM(CASE WHEN confirmed_at > UTC_TIMESTAMP() - INTERVAL 7 DAY THEN usd_cents END), 0) AS usd7
       FROM market_trades WHERE collection_id = ? AND status = 'CONFIRMED' AND kind IN ('buy', 'accept')`,
      [c.id]
    ),
    query(
      `SELECT DATE_FORMAT(confirmed_at, '%Y-%m-%d') AS day, COUNT(*) AS sales, SUM(usd_cents) AS usd FROM market_trades
       WHERE collection_id = ? AND status = 'CONFIRMED' AND kind IN ('buy', 'accept') AND confirmed_at > UTC_TIMESTAMP() - INTERVAL 30 DAY
       GROUP BY day ORDER BY day`,
      [c.id]
    ),
    query(
      `SELECT COUNT(*) AS n, COALESCE(SUM(usd_cents), 0) AS usd, MIN(confirmed_at) AS first_at, MAX(confirmed_at) AS last_at, COUNT(DISTINCT wallet) AS minters
       FROM mints WHERE collection_id = ? AND status = 'CONFIRMED' AND kind = 'mint'`,
      [c.id]
    ),
    query(
      `SELECT COUNT(*) AS n FROM mints WHERE collection_id = ? AND status = 'CONFIRMED' AND kind = 'mint' AND confirmed_at <= COALESCE(?, UTC_TIMESTAMP()) + INTERVAL 1 DAY`,
      [c.id, c.live_at]
    ),
  ]);
  const s = sales[0];
  const m = mintStats[0];
  const { getTokenMeta } = await import('./token-market');
  const { getPrices } = await import('./price');
  const [meta, prices] = await Promise.all([getTokenMeta().catch(() => null), getPrices().catch(() => null)]);
  const royaltyTokens = meta ? Number(BigInt(s.royalty)) / 10 ** meta.decimals : null;

  let holderStats = null;
  if (holders) {
    const people = holders.filter((h) => h.wallet !== 'pool');
    const held = people.reduce((a, h) => a + h.count, 0);
    const names = new Map();
    const top = people.slice(0, 10);
    if (top.length) {
      const rows = await query(`SELECT wallet_address, x_handle FROM users WHERE x_verified_at IS NOT NULL AND wallet_address IN (${top.map(() => '?').join(', ')})`, top.map((h) => h.wallet));
      for (const r of rows) names.set(r.wallet_address, r.x_handle);
    }
    holderStats = {
      holders: people.length,
      inPool: holders.find((h) => h.wallet === 'pool')?.count ?? 0,
      // how many different wallets per NFT held: 100% = everyone holds one
      unique: held ? people.length / held : null,
      buckets: BUCKETS.map(([lo, hi, label]) => ({ label, wallets: people.filter((h) => h.count >= lo && h.count <= hi).length })),
      top: top.map((h) => ({ wallet: h.wallet, handle: names.get(h.wallet) ?? null, count: h.count, pct: held ? (h.count / held) * 100 : 0 })),
    };
  }

  const liveAt = c.live_at ? new Date(c.live_at) : null;
  const soldOutAt = Number(c.minted) >= Number(c.supply) && m.last_at ? new Date(m.last_at) : null;
  const hoursLive = liveAt ? Math.max(1, (Date.now() - liveAt.getTime()) / 3600_000) : null;
  return {
    slug: c.slug,
    name: c.name,
    supply: Number(c.supply),
    minted: Number(c.minted),
    holders: holderStats,
    secondary: {
      sales: Number(s.n),
      volumeUsd: Number(s.usd) / 100,
      volume7dUsd: Number(s.usd7) / 100,
      royaltyTokens,
      royaltyUsd: royaltyTokens != null && prices ? royaltyTokens * prices.token : null,
      symbol: meta?.symbol ?? null,
      // every one of the last 30 days, with nothing on the quiet ones
      daily: (() => {
        const by = new Map(daily.map((d) => [d.day, d]));
        return Array.from({ length: 30 }, (_, i) => {
          const day = new Date(Date.now() - (29 - i) * 86400_000).toISOString().slice(0, 10);
          const d = by.get(day);
          return { day, sales: d ? Number(d.sales) : 0, usd: d ? Number(d.usd) / 100 : 0 };
        });
      })(),
    },
    mint: {
      minted: Number(m.n),
      minters: Number(m.minters),
      volumeUsd: Number(m.usd) / 100,
      firstDay: Number(firstDay[0]?.n ?? 0),
      perHour: hoursLive && !soldOutAt ? Number(m.n) / hoursLive : null,
      soldOutHours: soldOutAt && liveAt ? Math.max(0, (soldOutAt - liveAt) / 3600_000) : null,
    },
  };
}

// ── announcements ──

const ANNOUNCE_PER_DAY = 3;

export async function listAnnouncements(collectionId, limit = 5) {
  const lim = Math.max(1, Math.min(20, Number(limit) || 5));
  const rows = await query(`SELECT id, title, body, url, sent, created_at FROM announcements WHERE collection_id = ? ORDER BY id DESC LIMIT ${lim}`, [String(collectionId).slice(0, 36)]);
  return rows.map((r) => ({ id: Number(r.id), title: r.title, body: r.body, url: r.url, sent: Number(r.sent), at: r.created_at }));
}

/** A creator's update for every holder: saved now, sent to the bells in the background. */
export async function postAnnouncement(user, collectionId, { title, body, url }) {
  const c = await getOwnedCollection(user, collectionId);
  if (!c.collection_address) throw new CollectionError("This collection isn't on-chain yet");
  const t = String(title ?? '').trim().slice(0, 120);
  if (t.length < 3) throw new CollectionError('Write a short title');
  const b = String(body ?? '').trim().slice(0, 1000) || null;
  let link = String(url ?? '').trim().slice(0, 300) || null;
  if (link && !/^https:\/\/[^\s]+$/i.test(link)) throw new CollectionError('Links must start with https://');
  const [{ n }] = await query('SELECT COUNT(*) AS n FROM announcements WHERE collection_id = ? AND created_at > UTC_TIMESTAMP() - INTERVAL 1 DAY', [c.id]);
  if (Number(n) >= ANNOUNCE_PER_DAY) throw new CollectionError(`Up to ${ANNOUNCE_PER_DAY} updates a day. Try again tomorrow.`);
  await query('INSERT INTO announcements (collection_id, user_id, title, body, url) VALUES (?, ?, ?, ?, ?)', [c.id, user.id, t, b, link]);
  return { announcements: await listAnnouncements(c.id) };
}

/** Worker: sends queued announcements to every holder who has a Candybook account. */
export async function runAnnouncements() {
  const [a] = await query("SELECT a.*, c.slug, c.name, c.image_url, c.collection_address, c.id AS cid FROM announcements a JOIN collections c ON c.id = a.collection_id WHERE a.status = 'QUEUED' ORDER BY a.id LIMIT 1");
  if (!a) return;
  await query("UPDATE announcements SET status = 'SENDING' WHERE id = ?", [a.id]);
  try {
    const c = { id: a.cid, collection_address: a.collection_address };
    const wallets = (await holdersOf(c)).filter((h) => h.wallet !== 'pool').map((h) => h.wallet);
    let sent = 0;
    for (let i = 0; i < wallets.length; i += 500) {
      const chunk = wallets.slice(i, i + 500);
      const users = await query(`SELECT id FROM users WHERE wallet_address IN (${chunk.map(() => '?').join(', ')})`, chunk);
      for (const u of users) {
        await notify(u.id, {
          kind: 'announce',
          title: `${a.name}: ${a.title}`,
          body: a.body ? a.body.slice(0, 380) : 'An update from the creator.',
          url: `/c/${a.slug}#updates`,
          image: a.image_url,
        }).catch(() => undefined);
        sent++;
      }
    }
    await query("UPDATE announcements SET status = 'SENT', sent = ? WHERE id = ?", [sent, a.id]);
  } catch (e) {
    await query("UPDATE announcements SET status = 'QUEUED' WHERE id = ?", [a.id]);
    throw e;
  }
}

// ── allowlist from a snapshot ──

/**
 * Fills one allowlist phase of the creator's collection from the holders of another collection (slug or
 * collection address) or the DAO's latest vote snapshot. mode: 'add' keeps who's already on it,
 * 'replace' starts over. Returns { added, total }.
 */
export async function allowlistFromSnapshot(user, collectionId, { phase, source, from, minHeld = 1, walletLimit = null, mode = 'add' }) {
  const c = await getOwnedCollection(user, collectionId);
  const phases = await getPhases(c.id);
  const p = phases.find((x) => x.idx === Number(phase));
  if (!p) throw new CollectionError('Pick a phase');
  if (p.gate !== 'allowlist') throw new CollectionError('That phase is open to everyone. Pick an allowlist phase.');
  const min = Math.max(1, Math.round(Number(minHeld) || 1));
  const limit = walletLimit == null || walletLimit === '' ? null : Math.round(Number(walletLimit));
  if (limit != null && (!Number.isInteger(limit) || limit < 1)) throw new CollectionError('Per-wallet limit: a whole number, or leave it empty');

  let wallets = [];
  if (source === 'dao') {
    const [last] = await query('SELECT proposal_id FROM dao_snapshots ORDER BY proposal_id DESC LIMIT 1');
    if (!last) throw new CollectionError('The DAO has no vote snapshot yet');
    wallets = (await query('SELECT wallet FROM dao_snapshots WHERE proposal_id = ? AND nfts >= ?', [last.proposal_id, min])).map((r) => r.wallet);
  } else {
    const key = String(from ?? '').trim();
    if (!key) throw new CollectionError('Enter a collection: its Candybook link, slug or collection address');
    const slug = key.replace(/^https?:\/\/[^/]+\/c\//i, '').replace(/[/?#].*$/, '');
    const src = (await getBySlug(slug)) ?? { id: `addr:${key}`, collection_address: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(key) ? key : null };
    if (!src.collection_address) throw new CollectionError("Couldn't find that collection");
    wallets = (await holdersOf(src)).filter((h) => h.wallet !== 'pool' && h.count >= min).map((h) => h.wallet);
  }
  wallets = [...new Set(wallets)].slice(0, 50_000);
  if (!wallets.length) throw new CollectionError('No wallets match');

  if (mode === 'replace') await query('DELETE FROM collection_allowlist WHERE collection_id = ? AND phase_idx = ?', [c.id, p.idx]);
  const [{ n: before }] = await query('SELECT COUNT(*) AS n FROM collection_allowlist WHERE collection_id = ? AND phase_idx = ?', [c.id, p.idx]);
  for (let i = 0; i < wallets.length; i += 500) {
    const chunk = wallets.slice(i, i + 500);
    await query(
      `INSERT INTO collection_allowlist (collection_id, wallet, phase_idx, wallet_limit) VALUES ${chunk.map(() => '(?, ?, ?, ?)').join(', ')}
       ON DUPLICATE KEY UPDATE wallet_limit = COALESCE(VALUES(wallet_limit), wallet_limit)`,
      chunk.flatMap((w) => [c.id, w, p.idx, limit])
    );
  }
  const [{ n: total }] = await query('SELECT COUNT(*) AS n FROM collection_allowlist WHERE collection_id = ? AND phase_idx = ?', [c.id, p.idx]);
  return { added: Number(total) - Number(before), total: Number(total), phase: p.name };
}
