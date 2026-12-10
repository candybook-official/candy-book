import { query } from './db';
import { getSettings } from './settings';
import { AdminError } from './admin';

/*
 * Platform pages for token holders and the community: the burn tracker (fees burned and sent to the
 * treasury), leaderboards (collectors, traders, creators) and points seasons. Points are worked out from
 * what people did in a season's dates, so nothing needs storing as it happens:
 *   1 point per $1 spent minting, buying (marketplace or pool) and on raffle tickets, ½ point per $1 sold.
 * Trades between a wallet and itself count for nothing.
 */

const CACHE_MS = 60_000;
const cache = (globalThis.__cbStats ??= new Map());
async function cached(key, fn, ms = CACHE_MS) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.value;
  const value = await fn();
  if (cache.size > 200) cache.clear();
  cache.set(key, { at: Date.now(), value });
  return value;
}

// ── burn tracker ──

export async function burnStats() {
  return cached('burn', async () => {
    const { getTokenMeta } = await import('./token-market');
    const { getPrices } = await import('./price');
    const [meta, prices, settings, [totals], byKind, daily] = await Promise.all([
      getTokenMeta(),
      getPrices().catch(() => ({ token: 0 })),
      getSettings(),
      query('SELECT COALESCE(SUM(burn_raw), 0) AS burn, COALESCE(SUM(treasury_raw), 0) AS treasury, COALESCE(SUM(fee_raw), 0) AS fees, COUNT(*) AS n FROM fee_ledger'),
      query('SELECT kind, COALESCE(SUM(burn_raw), 0) AS burn, COALESCE(SUM(treasury_raw), 0) AS treasury, COUNT(*) AS n FROM fee_ledger GROUP BY kind ORDER BY burn DESC'),
      query(
        `SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS day, COALESCE(SUM(burn_raw), 0) AS burn, COALESCE(SUM(treasury_raw), 0) AS treasury
         FROM fee_ledger WHERE created_at > UTC_DATE() - INTERVAL 89 DAY GROUP BY day ORDER BY day`
      ),
    ]);
    const tok = (raw) => Number(BigInt(raw ?? 0)) / 10 ** meta.decimals;
    let supply = null;
    try {
      const { getConnection } = await import('./solana');
      const { PublicKey } = await import('@solana/web3.js');
      const s = await getConnection().getTokenSupply(new PublicKey(meta.mint));
      supply = Number(s.value.uiAmountString ?? s.value.uiAmount);
    } catch {
      // RPC trouble: no supply figure this time
    }
    const burned = tok(totals.burn);
    // fill missing days so the chart has every day of the last 90
    const byDay = new Map(daily.map((d) => [d.day, d]));
    const days = [];
    for (let i = 89; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10);
      const r = byDay.get(d);
      days.push({ day: d, burned: r ? tok(r.burn) : 0, treasury: r ? tok(r.treasury) : 0 });
    }
    const LABEL = { mint: 'Mints', sale: 'Marketplace sales', launch: 'Launch fees', raffle: 'Raffles', discord: 'Discord bot', api: 'API plans', ai: 'AI generator' };
    return {
      symbol: meta.symbol,
      mint: meta.mint,
      priceUsd: prices.token ?? 0,
      burned,
      burnedUsd: burned * (prices.token ?? 0),
      treasury: tok(totals.treasury),
      treasuryUsd: tok(totals.treasury) * (prices.token ?? 0),
      payments: Number(totals.n),
      supply,
      burnedPct: supply != null && supply + burned > 0 ? (burned / (supply + burned)) * 100 : null,
      bySource: byKind.map((k) => ({ kind: k.kind, label: LABEL[k.kind] ?? k.kind, burned: tok(k.burn), treasury: tok(k.treasury), payments: Number(k.n) })),
      days,
      fees: { feePct: settings.feeBps / 100, holderFeePct: settings.holderFeeBps / 100, holderThresholdUsd: settings.holderThresholdUsd },
    };
  });
}

// ── activity per wallet (leaderboards and points) ──

const PERIODS = { week: 7, month: 30, all: null };

/** [{ wallet, spentCents, soldCents, mints, buys, sells, tickets }] for a time window. */
async function activity(from, to) {
  const w = (col) => `${col} >= ? AND ${col} < ?`;
  const a = [from, to];
  const [mints, buys, sells, poolBuys, poolSells, tickets] = await Promise.all([
    query(`SELECT wallet, COUNT(*) AS n, SUM(usd_cents) AS c FROM mints WHERE status = 'CONFIRMED' AND kind = 'mint' AND ${w('confirmed_at')} GROUP BY wallet`, a),
    query(
      `SELECT IF(kind = 'buy', wallet, counterparty) AS wallet, COUNT(*) AS n, SUM(usd_cents) AS c FROM market_trades
       WHERE status = 'CONFIRMED' AND kind IN ('buy', 'accept') AND wallet <> counterparty AND ${w('confirmed_at')} GROUP BY 1`,
      a
    ),
    query(
      `SELECT IF(kind = 'buy', counterparty, wallet) AS wallet, COUNT(*) AS n, SUM(usd_cents) AS c FROM market_trades
       WHERE status = 'CONFIRMED' AND kind IN ('buy', 'accept') AND wallet <> counterparty AND ${w('confirmed_at')} GROUP BY 1`,
      a
    ),
    query(`SELECT wallet, COUNT(*) AS n, SUM(usd_cents) AS c FROM pool_trades WHERE status = 'CONFIRMED' AND kind = 'buy' AND ${w('confirmed_at')} GROUP BY wallet`, a),
    query(`SELECT wallet, COUNT(*) AS n, SUM(usd_cents) AS c FROM pool_trades WHERE status = 'CONFIRMED' AND kind = 'sell' AND ${w('confirmed_at')} GROUP BY wallet`, a),
    query(`SELECT wallet, SUM(tickets) AS n, SUM(usd_cents) AS c FROM raffle_entries WHERE status = 'CONFIRMED' AND ${w('created_at')} GROUP BY wallet`, a),
  ]);
  const by = new Map();
  const row = (wallet) => {
    if (!by.has(wallet)) by.set(wallet, { wallet, spentCents: 0, soldCents: 0, mints: 0, buys: 0, sells: 0, tickets: 0 });
    return by.get(wallet);
  };
  for (const r of mints) Object.assign(row(r.wallet), { mints: Number(r.n) }).spentCents += Number(r.c ?? 0);
  for (const r of [...buys, ...poolBuys]) {
    const e = row(r.wallet);
    e.buys += Number(r.n);
    e.spentCents += Number(r.c ?? 0);
  }
  for (const r of [...sells, ...poolSells]) {
    const e = row(r.wallet);
    e.sells += Number(r.n);
    e.soldCents += Number(r.c ?? 0);
  }
  for (const r of tickets) {
    const e = row(r.wallet);
    e.tickets += Number(r.n);
    e.spentCents += Number(r.c ?? 0);
  }
  by.delete(null);
  return [...by.values()];
}

/** Verified X handles for wallets (to show names on the boards). */
async function handles(wallets) {
  if (!wallets.length) return new Map();
  const rows = await query(`SELECT wallet_address, x_handle, x_avatar FROM users WHERE x_verified_at IS NOT NULL AND wallet_address IN (${wallets.map(() => '?').join(', ')})`, wallets);
  return new Map(rows.map((r) => [r.wallet_address, { handle: r.x_handle, avatar: r.x_avatar }]));
}

const windowOf = (period) => {
  const days = PERIODS[period] ?? 7;
  return [days ? new Date(Date.now() - days * 86400_000) : new Date('2020-01-01'), new Date(Date.now() + 60_000)];
};

/** board: collectors | traders | creators; period: week | month | all. Top 50. */
export async function leaderboard(board = 'collectors', period = 'week') {
  const b = ['collectors', 'traders', 'creators'].includes(board) ? board : 'collectors';
  const p = PERIODS[period] !== undefined ? period : 'week';
  return cached(`lb:${b}:${p}`, async () => {
    const [from, to] = windowOf(p);
    let rows;
    if (b === 'creators') {
      const [mintVol, saleVol] = await Promise.all([
        query(
          `SELECT c.creator_wallet AS wallet, SUM(m.usd_cents) AS c, COUNT(*) AS n FROM mints m JOIN collections c ON c.id = m.collection_id
           WHERE m.status = 'CONFIRMED' AND m.kind = 'mint' AND m.confirmed_at >= ? AND m.confirmed_at < ? AND c.suspended = 0 GROUP BY c.creator_wallet`,
          [from, to]
        ),
        query(
          `SELECT c.creator_wallet AS wallet, SUM(t.usd_cents) AS c, COUNT(*) AS n FROM market_trades t JOIN collections c ON c.id = t.collection_id
           WHERE t.status = 'CONFIRMED' AND t.kind IN ('buy', 'accept') AND t.confirmed_at >= ? AND t.confirmed_at < ? AND c.suspended = 0 AND c.external = 0 GROUP BY c.creator_wallet`,
          [from, to]
        ),
      ]);
      const by = new Map();
      for (const r of mintVol) by.set(r.wallet, { wallet: r.wallet, mintUsd: Number(r.c ?? 0) / 100, mints: Number(r.n), salesUsd: 0, sales: 0 });
      for (const r of saleVol) {
        const e = by.get(r.wallet) ?? { wallet: r.wallet, mintUsd: 0, mints: 0, salesUsd: 0, sales: 0 };
        e.salesUsd = Number(r.c ?? 0) / 100;
        e.sales = Number(r.n);
        by.set(r.wallet, e);
      }
      rows = [...by.values()].map((e) => ({ ...e, score: e.mintUsd + e.salesUsd })).sort((x, y) => y.score - x.score);
    } else {
      const act = await activity(from, to);
      rows = act
        .map((e) =>
          b === 'collectors'
            ? { wallet: e.wallet, score: e.spentCents / 100, nfts: e.mints + e.buys, mints: e.mints, buys: e.buys }
            : { wallet: e.wallet, score: (e.spentCents + e.soldCents) / 100, trades: e.buys + e.sells, buys: e.buys, sells: e.sells }
        )
        .filter((e) => (b === 'collectors' ? e.nfts > 0 : e.trades > 0))
        .sort((x, y) => y.score - x.score);
    }
    rows = rows.filter((r) => r.wallet && r.score > 0).slice(0, 50);
    const names = await handles(rows.map((r) => r.wallet));
    return { board: b, period: p, rows: rows.map((r, i) => ({ place: i + 1, ...r, ...(names.get(r.wallet) ?? {}) })) };
  });
}

// ── points seasons ──

const seasonView = (s) => ({ id: Number(s.id), name: s.name, startsAt: s.starts_at, endsAt: s.ends_at, rewards: s.rewards, live: new Date(s.starts_at) <= new Date() && new Date() < new Date(s.ends_at) });

export async function seasons() {
  return (await query('SELECT * FROM point_seasons ORDER BY starts_at DESC LIMIT 50')).map(seasonView);
}

/** The season shown by default: the live one, else the latest that has started. */
async function currentSeason() {
  const [s] = await query('SELECT * FROM point_seasons WHERE starts_at <= UTC_TIMESTAMP() ORDER BY (ends_at > UTC_TIMESTAMP()) DESC, starts_at DESC LIMIT 1');
  return s ?? null;
}

/** A season's points table (top `limit`), and `me` (the signed-in wallet's place) when given. */
export async function seasonPoints(seasonId = null, { limit = 50, me = null } = {}) {
  const s = seasonId ? (await query('SELECT * FROM point_seasons WHERE id = ?', [Number(seasonId)]))[0] : await currentSeason();
  if (!s) return { season: null, rows: [], me: null, rules: RULES };
  const key = `pts:${s.id}`;
  const all = await cached(key, async () => {
    const act = await activity(new Date(s.starts_at), new Date(Math.min(Date.now() + 60_000, new Date(s.ends_at).getTime())));
    return act
      .map((e) => ({ wallet: e.wallet, points: Math.floor(e.spentCents / 100 + e.soldCents / 200), mints: e.mints, buys: e.buys, sells: e.sells, tickets: e.tickets }))
      .filter((e) => e.points > 0)
      .sort((a, b) => b.points - a.points)
      .map((e, i) => ({ place: i + 1, ...e }));
  });
  const top = all.slice(0, Math.min(500, limit));
  const names = await handles(top.map((r) => r.wallet));
  const mine = me ? all.find((r) => r.wallet === me) ?? { place: null, wallet: me, points: 0 } : null;
  return { season: seasonView(s), players: all.length, rows: top.map((r) => ({ ...r, ...(names.get(r.wallet) ?? {}) })), me: mine, rules: RULES };
}

export const RULES = [
  '1 point for every $1 you spend minting',
  '1 point for every $1 you spend buying (marketplace or pool)',
  '1 point for every $1 of raffle tickets',
  '½ point for every $1 you sell',
];

// ── admin ──

export async function saveSeason(input) {
  const name = String(input.name ?? '').trim().slice(0, 60);
  const start = new Date(input.startsAt);
  const end = new Date(input.endsAt);
  if (!name) throw new AdminError('Name the season');
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) throw new AdminError('Pick a start and an end after it');
  const rewards = String(input.rewards ?? '').trim().slice(0, 500) || null;
  if (input.id) await query('UPDATE point_seasons SET name = ?, starts_at = ?, ends_at = ?, rewards = ? WHERE id = ?', [name, start, end, rewards, Number(input.id)]);
  else await query('INSERT INTO point_seasons (name, starts_at, ends_at, rewards) VALUES (?, ?, ?, ?)', [name, start, end, rewards]);
  cache.clear();
  return seasons();
}

export async function deleteSeason(id) {
  await query('DELETE FROM point_payouts WHERE season_id = ?', [Number(id)]);
  await query('DELETE FROM point_seasons WHERE id = ?', [Number(id)]);
  cache.clear();
  return seasons();
}

/** Admin: a season's top 100 with what was paid to each. */
export async function seasonResults(id) {
  const pts = await seasonPoints(id, { limit: 100 });
  if (!pts.season) return { ...pts, payouts: {} };
  const paid = await query('SELECT wallet, amount, signature, paid_at FROM point_payouts WHERE season_id = ?', [pts.season.id]);
  return { ...pts, payouts: Object.fromEntries(paid.map((p) => [p.wallet, { amount: p.amount, signature: p.signature, paidAt: p.paid_at }])) };
}

export async function markPaid(id, { wallet, place, points, amount, signature }) {
  const w = String(wallet ?? '').slice(0, 64);
  if (!w) throw new AdminError('Which wallet?');
  await query(
    `INSERT INTO point_payouts (season_id, wallet, place, points, amount, signature, paid_at) VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())
     ON DUPLICATE KEY UPDATE amount = VALUES(amount), signature = VALUES(signature), paid_at = VALUES(paid_at)`,
    [Number(id), w, Number(place) || 0, Number(points) || 0, String(amount ?? '').slice(0, 60) || null, String(signature ?? '').slice(0, 100) || null]
  );
  return seasonResults(id);
}
