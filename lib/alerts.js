import { query } from './db';
import { CollectionError, getPhases, loadPhases, phaseState, publicView } from './collections';
import { notify } from './notifications';

/*
 * Things that bring people back at the right moment, all delivered through the bell:
 *   - price alerts on a collection: "the floor drops to $X or below" (fires once) and "a listing of rank
 *     #N or better appears" (every new one, optionally only at $Y or less)
 *   - mint reminders: "tell me when this mint goes live"
 * A worker checks them every minute.
 */

const MAX_ALERTS = 30;
const usd = (cents) => `$${(Number(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const id36 = (v) => String(v ?? '').slice(0, 36);

async function shownCollection(collectionId) {
  const [c] = await query("SELECT * FROM collections WHERE id = ? AND status IN ('LIVE', 'ENDING', 'CLOSED', 'EXTERNAL')", [id36(collectionId)]);
  if (!c) throw new CollectionError('Collection not found');
  return c;
}

// ── price alerts ──

const alertView = (a) => ({
  id: Number(a.id),
  collectionId: a.collection_id,
  kind: a.kind,
  usd: a.usd_cents != null ? Number(a.usd_cents) / 100 : null,
  maxRank: a.max_rank != null ? Number(a.max_rank) : null,
  active: Boolean(a.active),
  firedAt: a.fired_at,
});

/** The user's alerts, all or for one collection. */
export async function listAlerts(user, collectionId = null) {
  const rows = collectionId
    ? await query('SELECT * FROM price_alerts WHERE user_id = ? AND collection_id = ? ORDER BY id DESC', [user.id, id36(collectionId)])
    : await query('SELECT * FROM price_alerts WHERE user_id = ? ORDER BY id DESC', [user.id]);
  return { alerts: rows.map(alertView) };
}

/** input: { collectionId, kind: 'floor' | 'rank', usd?, maxRank? } */
export async function addAlert(user, input) {
  const c = await shownCollection(input.collectionId);
  const kind = input.kind === 'rank' ? 'rank' : input.kind === 'floor' ? 'floor' : null;
  if (!kind) throw new CollectionError('Pick an alert type');
  const cents = input.usd == null || input.usd === '' ? null : Math.round(Number(input.usd) * 100);
  if (cents != null && (!Number.isFinite(cents) || cents < 1 || cents > 100_000_000)) throw new CollectionError('Enter a price in USD');
  if (kind === 'floor' && cents == null) throw new CollectionError('Enter the floor price to be told about');
  const rank = input.maxRank == null || input.maxRank === '' ? null : Math.round(Number(input.maxRank));
  if (kind === 'rank' && (!Number.isInteger(rank) || rank < 1)) throw new CollectionError('Enter a rarity rank, like 100');
  if (kind === 'rank' && Number(c.supply) > 0 && rank > Number(c.supply)) throw new CollectionError(`This collection has ${c.supply} NFTs: pick a rank up to ${c.supply}`);
  const [{ n }] = await query('SELECT COUNT(*) AS n FROM price_alerts WHERE user_id = ?', [user.id]);
  if (Number(n) >= MAX_ALERTS) throw new CollectionError(`You have ${MAX_ALERTS} alerts. Remove one first.`);
  await query('INSERT INTO price_alerts (user_id, collection_id, kind, usd_cents, max_rank, checked_at) VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP())', [user.id, c.id, kind, cents, kind === 'rank' ? rank : null]);
  // Watching it too: alerts live on the watchlist page.
  await query('INSERT IGNORE INTO watchlist (user_id, collection_id) VALUES (?, ?)', [user.id, c.id]);
  return listAlerts(user, c.id);
}

/** Remove (on = undefined) or switch an alert on / off again. */
export async function changeAlert(user, alertId, on) {
  const id = Number(alertId);
  if (on === undefined) await query('DELETE FROM price_alerts WHERE id = ? AND user_id = ?', [id, user.id]);
  else await query('UPDATE price_alerts SET active = ?, checked_at = UTC_TIMESTAMP() WHERE id = ? AND user_id = ?', [on ? 1 : 0, id, user.id]);
  return listAlerts(user);
}

/** Worker: checks every active alert against the marketplace right now. */
export async function runAlerts() {
  const alerts = await query('SELECT a.*, c.slug, c.name, c.image_url FROM price_alerts a JOIN collections c ON c.id = a.collection_id WHERE a.active = 1 LIMIT 2000');
  if (!alerts.length) return;
  const { floorOf } = await import('./market');
  const floorCache = new Map();
  const floorFor = async (a) => {
    if (floorCache.has(a.collection_id)) return floorCache.get(a.collection_id);
    const [c] = await query('SELECT * FROM collections WHERE id = ?', [a.collection_id]);
    const [{ m }] = await query("SELECT MIN(usd_cents) AS m FROM market_listings WHERE collection_id = ? AND status = 'ACTIVE'", [a.collection_id]);
    const f = c ? await floorOf(c, m == null ? null : Number(m)).catch(() => ({ cents: null })) : { cents: null };
    floorCache.set(a.collection_id, f);
    return f;
  };
  for (const a of alerts) {
    try {
      if (a.kind === 'floor') {
        const f = await floorFor(a);
        if (f.cents != null && f.cents <= Number(a.usd_cents)) {
          await query('UPDATE price_alerts SET active = 0, fired_at = UTC_TIMESTAMP(), checked_at = UTC_TIMESTAMP() WHERE id = ?', [a.id]);
          const where = f.source === 'mint' ? ' (the mint price)' : f.source === 'pool' ? ' (the pool price)' : '';
          await notify(a.user_id, {
            kind: 'alert',
            title: `${a.name} floor is ${usd(f.cents)}${where}`,
            body: `Your alert for ${usd(a.usd_cents)} or less was hit. It's switched off now; turn it back on from your watchlist.`,
            url: `/c/${a.slug}#listings`,
            image: a.image_url,
          });
        }
      } else if (a.kind === 'rank') {
        const since = a.checked_at ?? a.created_at;
        const hits = await query(
          `SELECT l.asset, l.name, l.image, l.usd_cents, ci.rarity_rank FROM market_listings l
           JOIN collection_items ci ON ci.collection_id = l.collection_id AND ci.name = l.name
           WHERE l.collection_id = ? AND l.status = 'ACTIVE' AND l.created_at > ? AND ci.rarity_rank IS NOT NULL AND ci.rarity_rank <= ?
             ${a.usd_cents != null ? 'AND l.usd_cents <= ?' : ''}
           ORDER BY l.created_at ASC LIMIT 20`,
          a.usd_cents != null ? [a.collection_id, since, a.max_rank, a.usd_cents] : [a.collection_id, since, a.max_rank]
        );
        await query('UPDATE price_alerts SET checked_at = UTC_TIMESTAMP() WHERE id = ?', [a.id]);
        for (const h of hits) {
          await query('UPDATE price_alerts SET fired_at = UTC_TIMESTAMP() WHERE id = ?', [a.id]);
          await notify(a.user_id, {
            kind: 'alert',
            group: `rank:${a.id}`,
            title: (n) => (n === 1 ? `${h.name} (rank #${h.rarity_rank}) listed for ${usd(h.usd_cents)}` : `${n} listings of rank #${a.max_rank} or better in ${a.name}`),
            body: (n) => (n === 1 ? `A rare one in ${a.name}, from your alert.` : `Latest: ${h.name} (#${h.rarity_rank}) for ${usd(h.usd_cents)}.`),
            url: (n) => (n === 1 ? `/nft/${h.asset}` : `/c/${a.slug}#listings`),
            image: h.image,
          });
        }
      }
    } catch {
      // one bad alert doesn't stop the rest
    }
  }
}

// ── mint reminders ──

/** Is a reminder set for this collection? */
export async function hasReminder(user, collectionId) {
  const [r] = await query('SELECT notified_at FROM mint_reminders WHERE user_id = ? AND collection_id = ?', [user.id, id36(collectionId)]);
  return { reminder: Boolean(r && !r.notified_at) };
}

export async function setReminder(user, collectionId, on) {
  const c = await shownCollection(collectionId);
  if (on) await query('INSERT INTO mint_reminders (user_id, collection_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE notified_at = NULL, created_at = CURRENT_TIMESTAMP', [user.id, c.id]);
  else await query('DELETE FROM mint_reminders WHERE user_id = ? AND collection_id = ?', [user.id, c.id]);
  return { reminder: Boolean(on) };
}

/** Worker: tell everyone waiting on a collection whose mint just went live. */
export async function runReminders() {
  const waiting = await query(
    `SELECT DISTINCT c.* FROM mint_reminders r JOIN collections c ON c.id = r.collection_id
     WHERE r.notified_at IS NULL AND c.status = 'LIVE' AND c.suspended = 0 LIMIT 200`
  );
  for (const c of waiting) {
    const live = (await getPhases(c.id)).filter((p) => phaseState(p) === 'live');
    if (!live.length || Number(c.minted) >= Number(c.supply)) continue;
    const users = await query('SELECT user_id FROM mint_reminders WHERE collection_id = ? AND notified_at IS NULL', [c.id]);
    await query('UPDATE mint_reminders SET notified_at = UTC_TIMESTAMP() WHERE collection_id = ? AND notified_at IS NULL', [c.id]);
    const phase = live.length === 1 ? live[0].name : null;
    for (const u of users) {
      await notify(u.user_id, {
        kind: 'mintlive',
        title: `${c.name} is minting now`,
        body: phase ? `${phase} is live. You asked to be reminded.` : 'The mint is live. You asked to be reminded.',
        url: `/c/${c.slug}`,
        image: c.image_url,
      }).catch(() => undefined);
    }
  }
}

/**
 * Upcoming mints: launched collections whose first mint phase hasn't started yet, soonest first, plus the
 * ones live right now (newest first) when `live` is set.
 */
export async function upcomingMints(user, { page = 1, limit = 24 } = {}) {
  const rows = await query("SELECT * FROM collections WHERE status = 'LIVE' AND suspended = 0 AND minted < supply ORDER BY live_at DESC LIMIT 1000");
  const phases = await loadPhases(rows.map((c) => c.id));
  const now = new Date();
  const list = [];
  for (const c of rows) {
    const ps = phases.get(c.id) ?? [];
    if (!ps.length || ps.some((p) => phaseState(p, now) === 'live')) continue;
    const next = ps.filter((p) => phaseState(p, now) === 'upcoming').sort((a, b) => new Date(a.start_at) - new Date(b.start_at))[0];
    if (!next) continue;
    list.push({ ...publicView(c, ps), startsAt: next.start_at, nextPhase: next.name });
  }
  list.sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
  const total = list.length;
  const items = list.slice((page - 1) * limit, page * limit);
  if (user && items.length) {
    const ids = items.map((c) => c.id);
    const set = new Set(
      (await query(`SELECT collection_id FROM mint_reminders WHERE user_id = ? AND notified_at IS NULL AND collection_id IN (${ids.map(() => '?').join(', ')})`, [user.id, ...ids])).map(
        (r) => r.collection_id
      )
    );
    for (const c of items) c.reminder = set.has(c.id);
  }
  return { total, items };
}

// ── reports ──

export const REPORT_REASONS = {
  copy: 'A copy of another collection',
  scam: 'A scam or fake project',
  stolen: 'Stolen art',
  offensive: 'Offensive content',
  other: 'Something else',
};

export async function reportCollection(user, { collectionId, reason, details }) {
  const c = await shownCollection(collectionId);
  if (!REPORT_REASONS[reason]) throw new CollectionError('Pick a reason');
  const text = String(details ?? '').trim().slice(0, 1000) || null;
  if (reason === 'other' && !text) throw new CollectionError('Tell us what is wrong');
  await query(
    `INSERT INTO collection_reports (collection_id, user_id, reason, details) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE reason = VALUES(reason), details = VALUES(details), status = 'OPEN', created_at = CURRENT_TIMESTAMP, handled_at = NULL`,
    [c.id, user.id, reason, text]
  );
  return { ok: true };
}

/** Admin: reports by status (OPEN / DONE / DISMISSED), with the collection and how many reported it. */
export async function adminReports({ status = 'OPEN', page = 1 } = {}) {
  const st = ['OPEN', 'DONE', 'DISMISSED'].includes(status) ? status : 'OPEN';
  const pg = Math.max(1, Number(page) || 1);
  const [[{ n }], rows] = await Promise.all([
    query('SELECT COUNT(*) AS n FROM collection_reports WHERE status = ?', [st]),
    query(
      `SELECT r.*, c.slug, c.name, c.image_url, c.suspended, u.wallet_address AS reporter,
         (SELECT COUNT(*) FROM collection_reports x WHERE x.collection_id = r.collection_id AND x.status = 'OPEN') AS open_count
       FROM collection_reports r JOIN collections c ON c.id = r.collection_id LEFT JOIN users u ON u.id = r.user_id
       WHERE r.status = ? ORDER BY r.created_at DESC LIMIT 30 OFFSET ${(pg - 1) * 30}`,
      [st]
    ),
  ]);
  return {
    total: Number(n),
    page: pg,
    pages: Math.max(1, Math.ceil(Number(n) / 30)),
    reasons: REPORT_REASONS,
    reports: rows.map((r) => ({
      id: Number(r.id),
      collectionId: r.collection_id,
      slug: r.slug,
      name: r.name,
      image: r.image_url,
      suspended: Boolean(r.suspended),
      reason: r.reason,
      details: r.details,
      reporter: r.reporter,
      openCount: Number(r.open_count),
      status: r.status,
      at: r.created_at,
    })),
  };
}

export async function handleReport(id, status) {
  const st = status === 'DONE' || status === 'DISMISSED' ? status : 'OPEN';
  await query(`UPDATE collection_reports SET status = ?, handled_at = ${st === 'OPEN' ? 'NULL' : 'UTC_TIMESTAMP()'} WHERE id = ?`, [st, Number(id)]);
}

// ── portfolio ──

/**
 * What the user's Candybook NFTs are worth at each collection's floor now and at yesterday's floor (the
 * same NFTs), counting ones they have listed: { totalUsd, yesterdayUsd, changeUsd, changePct, collections }.
 */
export async function portfolio(user) {
  const { walletNfts } = await import('./nfts');
  const { floorOf } = await import('./market');
  const held = await walletNfts(user.wallet_address).catch(() => []);
  const listed = await query("SELECT asset, collection_id FROM market_listings WHERE seller_wallet = ? AND status = 'ACTIVE'", [user.wallet_address]);
  const bySlug = new Map();
  for (const n of held) if (n.slug) bySlug.set(n.slug, (bySlug.get(n.slug) ?? 0) + 1);
  const count = new Map(); // collection id -> { held, listed }
  if (bySlug.size) {
    const cols = await query(`SELECT id, slug FROM collections WHERE slug IN (${[...bySlug.keys()].map(() => '?').join(', ')})`, [...bySlug.keys()]);
    for (const c of cols) count.set(c.id, { held: bySlug.get(c.slug) ?? 0, listed: 0 });
  }
  for (const l of listed) {
    const e = count.get(l.collection_id) ?? { held: 0, listed: 0 };
    e.listed += 1;
    count.set(l.collection_id, e);
  }
  if (!count.size) return { totalUsd: 0, yesterdayUsd: 0, changeUsd: 0, changePct: null, nfts: 0, collections: [] };
  const ids = [...count.keys()];
  const marks = ids.map(() => '?').join(', ');
  const [cols, mins, yday] = await Promise.all([
    query(`SELECT * FROM collections WHERE id IN (${marks})`, ids),
    query(`SELECT collection_id, MIN(usd_cents) AS m FROM market_listings WHERE status = 'ACTIVE' AND collection_id IN (${marks}) GROUP BY collection_id`, ids),
    query(`SELECT collection_id, floor_cents FROM market_daily WHERE day = UTC_DATE() - INTERVAL 1 DAY AND collection_id IN (${marks})`, ids),
  ]);
  const minOf = new Map(mins.map((r) => [r.collection_id, r.m == null ? null : Number(r.m)]));
  const ydOf = new Map(yday.map((r) => [r.collection_id, r.floor_cents == null ? null : Number(r.floor_cents)]));
  const out = [];
  let total = 0;
  let before = 0;
  for (const c of cols) {
    const n = count.get(c.id);
    const qty = n.held + n.listed;
    const f = await floorOf(c, minOf.get(c.id) ?? null).catch(() => ({ cents: null }));
    const now = f.cents != null ? f.cents * qty : 0;
    const then = (ydOf.get(c.id) ?? f.cents ?? 0) * qty;
    total += now;
    before += then;
    out.push({
      slug: c.slug,
      name: c.name,
      image: c.image_url,
      verified: Boolean(c.verified),
      count: qty,
      listed: n.listed,
      floorUsd: f.cents != null ? f.cents / 100 : null,
      valueUsd: now / 100,
      changePct: then > 0 ? ((now - then) / then) * 100 : null,
    });
  }
  out.sort((a, b) => b.valueUsd - a.valueUsd);
  return {
    totalUsd: total / 100,
    yesterdayUsd: before / 100,
    changeUsd: (total - before) / 100,
    changePct: before > 0 ? ((total - before) / before) * 100 : null,
    nfts: out.reduce((s, c) => s + c.count, 0),
    collections: out,
  };
}
