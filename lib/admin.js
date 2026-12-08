import { query } from './db';
import { getSettings, clearSettingsCache } from './settings';
import { getTokenMeta } from './token-market';
import { getPrices } from './price';
import { formatTokens } from './token-math.mjs';
import { getLamports, getTokenRaw } from './solana';
import { deployerKeypair, escrowKeypair, marketKeypair, poolKeypair, serverSignerKeypair, treasuryPublicKey } from './keys';
import { cluster } from './config';

/*
 * The admin panel. Admins are users with users.is_admin = 1, or whose wallet is in ADMIN_WALLETS
 * (comma-separated, in .env.local). Every change is written to admin_actions.
 */

import { ban as apiBan, bans as apiBans, unban as apiUnban } from './api-gate';

export class AdminError extends Error {}

export const adminWallets = () =>
  (process.env.ADMIN_WALLETS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export const isAdmin = (user) => Boolean(user && (Number(user.is_admin) === 1 || (user.wallet_address && adminWallets().includes(user.wallet_address))));

export function requireAdmin(user) {
  if (!isAdmin(user)) throw new AdminError("You don't have access to this page");
}

export async function audit(admin, action, target, details) {
  await query('INSERT INTO admin_actions (admin_user_id, admin_wallet, action, target, details) VALUES (?, ?, ?, ?, ?)', [
    admin.id,
    admin.wallet_address ?? null,
    action,
    target ?? null,
    details ? JSON.stringify(details) : null,
  ]);
}

const num = (v) => Number(v ?? 0);

// ── overview ──

export async function overview() {
  const meta = await getTokenMeta().catch(() => null);
  const prices = await getPrices().catch(() => null);
  const tok = (raw) => (meta ? formatTokens(BigInt(raw ?? 0), meta.decimals, 0) : String(raw ?? 0));
  const usdOf = (raw) => (meta && prices?.token ? Number(((Number(raw ?? 0) / 10 ** meta.decimals) * prices.token).toFixed(2)) : null);
  const [[users], statuses, [mints], fees, [market], [pool], [escrow], [launchFees]] = await Promise.all([
    query("SELECT COUNT(*) AS n, SUM(created_at > UTC_TIMESTAMP() - INTERVAL 1 DAY) AS today FROM users"),
    query('SELECT status, COUNT(*) AS n FROM collections GROUP BY status'),
    query("SELECT COUNT(*) AS n, COALESCE(SUM(usd_cents), 0) AS cents, SUM(confirmed_at > UTC_TIMESTAMP() - INTERVAL 1 DAY) AS today FROM mints WHERE status = 'CONFIRMED'"),
    query('SELECT kind, COUNT(*) AS n, COALESCE(SUM(fee_raw), 0) AS fee, COALESCE(SUM(treasury_raw), 0) AS treasury, COALESCE(SUM(burn_raw), 0) AS burn FROM fee_ledger GROUP BY kind'),
    query("SELECT COUNT(*) AS n, COALESCE(SUM(usd_cents), 0) AS cents FROM market_trades WHERE kind IN ('buy', 'accept') AND status = 'CONFIRMED'"),
    query("SELECT COUNT(*) AS n FROM pool_trades WHERE status = 'CONFIRMED'"),
    query("SELECT COALESCE(SUM(escrow_raw - escrow_released_raw), 0) AS held, SUM(escrow = 1 AND escrow_stage <> 'done') AS open FROM collections WHERE escrow = 1"),
    query("SELECT COUNT(*) AS n FROM launch_payments WHERE status = 'CONFIRMED'").catch(() => [{ n: 0 }]),
  ]);
  let feeTotal = 0n;
  let burnTotal = 0n;
  let treasuryTotal = 0n;
  for (const f of fees) {
    feeTotal += BigInt(f.fee);
    burnTotal += BigInt(f.burn);
    treasuryTotal += BigInt(f.treasury);
  }
  return {
    tokenPriceUsd: prices?.token ?? null,
    symbol: meta?.symbol ?? 'CANDYBOOK',
    users: { total: num(users.n), today: num(users.today) },
    collections: Object.fromEntries(statuses.map((s) => [s.status, num(s.n)])),
    mints: { total: num(mints.n), today: num(mints.today), volumeUsd: num(mints.cents) / 100 },
    market: { sales: num(market.n), volumeUsd: num(market.cents) / 100 },
    poolTrades: num(pool.n),
    launches: num(launchFees.n),
    escrow: { held: tok(escrow.held), heldUsd: usdOf(escrow.held), open: num(escrow.open) },
    fees: {
      total: tok(feeTotal),
      totalUsd: usdOf(feeTotal),
      treasury: tok(treasuryTotal),
      treasuryUsd: usdOf(treasuryTotal),
      burned: tok(burnTotal),
      burnedUsd: usdOf(burnTotal),
      byKind: fees.map((f) => ({ kind: f.kind, count: num(f.n), fee: tok(f.fee), feeUsd: usdOf(f.fee) })),
    },
  };
}

/** The server wallets with their SOL and $CANDYBOOK balances. */
export async function wallets() {
  const list = [
    ['Treasury', 'Gets half of every fee', () => treasuryPublicKey()],
    ['Deployer', 'Pays to deploy launches (refilled by launch payments); keep SOL here', () => deployerKeypair().publicKey],
    ['Server signer', 'Co-signs mints (third-party signer)', () => serverSignerKeypair().publicKey],
    ['Pool', 'Holds the bonding-curve pool tokens and NFTs', () => poolKeypair().publicKey],
    ['Escrow', 'Holds Protected launch creator shares', () => escrowKeypair().publicKey],
    ['Market', 'Holds listed NFTs and offer tokens', () => marketKeypair().publicKey],
  ];
  const meta = await getTokenMeta().catch(() => null);
  return Promise.all(
    list.map(async ([name, role, key]) => {
      let address;
      try {
        address = key().toBase58();
      } catch {
        return { name, role, missing: true };
      }
      const [lamports, raw] = await Promise.all([getLamports(address).catch(() => null), meta ? getTokenRaw(address, meta.mint, meta.tokenProgram).catch(() => null) : null]);
      return {
        name,
        role,
        address,
        sol: lamports == null ? null : Number(lamports) / 1e9,
        tokens: raw == null || !meta ? null : formatTokens(raw, meta.decimals, 0),
        lowSol: name === 'Deployer' && lamports != null && Number(lamports) < 0.5e9,
      };
    })
  );
}

// ── collections ──

// EXTERNAL: third-party collections on the marketplace (suspend one to stop trading it).
const STATUSES = ['DRAFT', 'CHECKING', 'READY', 'UPLOADING', 'DEPLOYING', 'LIVE', 'ENDING', 'CLOSED', 'INVALID', 'EXTERNAL'];

export async function collections({ q = '', status = '', flag = '', page = 1, limit = 20 }) {
  const where = ['1 = 1'];
  const args = [];
  const s = String(q).trim().slice(0, 64);
  if (s) {
    where.push('(name LIKE ? OR slug LIKE ? OR creator_wallet = ? OR collection_address = ? OR id = ?)');
    args.push(`%${s}%`, `%${s}%`, s, s, s);
  }
  if (STATUSES.includes(status)) {
    where.push('status = ?');
    args.push(status);
  }
  if (flag === 'suspended') where.push('suspended = 1');
  if (flag === 'verified') where.push('verified = 1');
  if (flag === 'featured') where.push('featured = 1');
  const w = where.join(' AND ');
  const [[count], rows] = await Promise.all([
    query(`SELECT COUNT(*) AS n FROM collections WHERE ${w}`, args),
    query(
      `SELECT id, slug, name, image_url, status, status_message, standard, pricing, supply, minted, creator_wallet, x_url,
              featured, verified, suspended, suspended_reason, escrow, created_at, live_at
       FROM collections WHERE ${w} ORDER BY created_at DESC LIMIT ${Number(limit)} OFFSET ${Number((page - 1) * limit)}`,
      args
    ),
  ]);
  return {
    total: num(count.n),
    page,
    limit,
    pages: Math.max(1, Math.ceil(num(count.n) / limit)),
    statuses: STATUSES,
    rows: rows.map((c) => ({
      id: c.id,
      slug: c.slug,
      name: c.name,
      image: c.image_url,
      status: c.status,
      statusMessage: c.status_message,
      standard: c.standard,
      pricing: c.pricing,
      supply: c.supply,
      minted: c.minted,
      creator: c.creator_wallet,
      x: c.x_url,
      featured: Boolean(c.featured),
      verified: Boolean(c.verified),
      suspended: Boolean(c.suspended),
      suspendedReason: c.suspended_reason,
      escrow: Boolean(c.escrow),
      createdAt: c.created_at,
      liveAt: c.live_at,
    })),
  };
}

export async function setFlag(admin, id, flag, on, reason) {
  const [c] = await query('SELECT id, name, status FROM collections WHERE id = ?', [String(id)]);
  if (!c) throw new AdminError('Collection not found');
  const v = on ? 1 : 0;
  if (flag === 'featured') {
    if (on && c.status !== 'LIVE') throw new AdminError('Only live collections can be featured');
    await query('UPDATE collections SET featured = ?, featured_at = IF(? = 1, UTC_TIMESTAMP(), featured_at) WHERE id = ?', [v, v, c.id]);
  } else if (flag === 'verified') {
    await query('UPDATE collections SET verified = ?, verified_at = IF(? = 1, UTC_TIMESTAMP(), NULL), verify_code = NULL WHERE id = ?', [v, v, c.id]);
  } else if (flag === 'suspended') {
    const why = String(reason ?? '').trim().slice(0, 300);
    if (on && !why) throw new AdminError('Give a reason (it is shown on the collection page)');
    await query('UPDATE collections SET suspended = ?, suspended_reason = ?, suspended_at = IF(? = 1, UTC_TIMESTAMP(), NULL), featured = IF(? = 1, 0, featured) WHERE id = ?', [
      v,
      on ? why : null,
      v,
      v,
      c.id,
    ]);
  } else throw new AdminError('Unknown change');
  await audit(admin, `${on ? '' : 'un'}${flag === 'suspended' ? 'suspend' : flag === 'verified' ? 'verify' : 'feature'}`, c.id, { name: c.name, reason: reason || undefined });
  return { ok: true };
}

// ── launches that need a look ──

export async function launches() {
  const rows = await query(
    `SELECT id, slug, name, status, status_message, progress, progress_total, attempts, retry_at, creator_wallet, updated_at
     FROM collections WHERE status IN ('CHECKING', 'READY', 'UPLOADING', 'DEPLOYING', 'ENDING', 'INVALID') ORDER BY updated_at DESC LIMIT 100`
  );
  return rows.map((c) => ({
    id: c.id,
    slug: c.slug,
    name: c.name,
    status: c.status,
    message: c.status_message,
    progress: c.progress_total ? Math.round((num(c.progress) / num(c.progress_total)) * 100) : null,
    attempts: num(c.attempts),
    retryAt: c.retry_at,
    creator: c.creator_wallet,
    updatedAt: c.updated_at,
  }));
}

/** Clears the backoff so the worker picks the launch up on its next tick. */
export async function retryLaunch(admin, id) {
  const r = await query("UPDATE collections SET attempts = 0, retry_at = NULL WHERE id = ? AND status IN ('CHECKING', 'READY', 'UPLOADING', 'DEPLOYING', 'ENDING')", [String(id)]);
  if (!r.affectedRows) throw new AdminError("That launch isn't waiting on anything");
  await audit(admin, 'retry_launch', String(id));
  return { ok: true };
}

// ── logs ──

export async function logs({ kind = '', failed = false, q = '', page = 1, limit = 30 }) {
  const where = ['1 = 1'];
  const args = [];
  if (kind) {
    where.push('l.kind = ?');
    args.push(String(kind).slice(0, 32));
  }
  if (failed) where.push('l.ok = 0');
  const s = String(q).trim().slice(0, 100);
  if (s) {
    where.push('(l.ref_id = ? OR l.message LIKE ? OR u.wallet_address = ?)');
    args.push(s, `%${s}%`, s);
  }
  const w = where.join(' AND ');
  const [[count], rows, kinds] = await Promise.all([
    query(`SELECT COUNT(*) AS n FROM tx_log l LEFT JOIN users u ON u.id = l.user_id WHERE ${w}`, args),
    query(
      `SELECT l.id, l.kind, l.ref_id, l.stage, l.ok, l.message, l.details, l.created_at, u.wallet_address
       FROM tx_log l LEFT JOIN users u ON u.id = l.user_id WHERE ${w} ORDER BY l.id DESC LIMIT ${Number(limit)} OFFSET ${Number((page - 1) * limit)}`,
      args
    ),
    query('SELECT DISTINCT kind FROM tx_log ORDER BY kind'),
  ]);
  return {
    total: num(count.n),
    page,
    limit,
    pages: Math.max(1, Math.ceil(num(count.n) / limit)),
    kinds: kinds.map((k) => k.kind),
    rows: rows.map((r) => ({
      id: String(r.id),
      kind: r.kind,
      ref: r.ref_id,
      stage: r.stage,
      ok: Boolean(r.ok),
      message: r.message,
      details: typeof r.details === 'string' ? r.details : r.details ? JSON.stringify(r.details) : null,
      wallet: r.wallet_address,
      at: r.created_at,
    })),
  };
}

export async function actions({ page = 1, limit = 30 }) {
  const [[count], rows] = await Promise.all([
    query('SELECT COUNT(*) AS n FROM admin_actions'),
    query(`SELECT * FROM admin_actions ORDER BY id DESC LIMIT ${Number(limit)} OFFSET ${Number((page - 1) * limit)}`),
  ]);
  return {
    total: num(count.n),
    page,
    limit,
    pages: Math.max(1, Math.ceil(num(count.n) / limit)),
    rows: rows.map((r) => ({ id: String(r.id), wallet: r.admin_wallet, action: r.action, target: r.target, details: typeof r.details === 'string' ? r.details : r.details ? JSON.stringify(r.details) : null, at: r.created_at })),
  };
}

// ── settings ──

const SETTING_RULES = {
  fee_bps: { label: 'Fee (basis points, 250 = 2.5%)', min: 0, max: 1000 },
  holder_fee_bps: { label: 'Holder fee (basis points, 150 = 1.5%)', min: 0, max: 1000 },
  holder_threshold_usd: { label: 'Holder rate needs this much $CANDYBOOK (USD)', min: 0, max: 100000 },
  launch_fee_usd: { label: 'Launch fee (USD)', min: 0, max: 10000 },
  api_builder_usd: { label: 'API Builder plan, 30 days (USD)', min: 1, max: 100000 },
  api_pro_usd: { label: 'API Pro plan, 30 days (USD)', min: 1, max: 100000 },
  discord_usd_month: { label: 'Discord bot, per month for outside collections (USD)', min: 1, max: 100000 },
  raffle_fee_usd: { label: 'Raffle creation fee (USD)', min: 0, max: 10000 },
};

export async function settings() {
  const s = await getSettings();
  return {
    rules: SETTING_RULES,
    values: { fee_bps: s.feeBps, holder_fee_bps: s.holderFeeBps, holder_threshold_usd: s.holderThresholdUsd, launch_fee_usd: s.launchFeeUsd, api_builder_usd: s.apiBuilderUsd, api_pro_usd: s.apiProUsd, discord_usd_month: s.discordUsdMonth, raffle_fee_usd: s.raffleFeeUsd },
    cluster,
  };
}

export async function saveSettings(admin, values) {
  const clean = {};
  for (const [k, rule] of Object.entries(SETTING_RULES)) {
    if (values?.[k] === undefined || values[k] === '') continue;
    const n = Number(values[k]);
    if (!Number.isFinite(n) || n < rule.min || n > rule.max) throw new AdminError(`${rule.label}: between ${rule.min} and ${rule.max}`);
    clean[k] = k.endsWith('_bps') ? Math.round(n) : Math.round(n * 100) / 100;
  }
  const fee = clean.fee_bps ?? (await getSettings()).feeBps;
  const holder = clean.holder_fee_bps ?? (await getSettings()).holderFeeBps;
  if (holder > fee) throw new AdminError("The holder fee can't be higher than the normal fee");
  for (const [k, v] of Object.entries(clean)) {
    await query('INSERT INTO settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [k, String(v)]);
  }
  clearSettingsCache();
  await audit(admin, 'settings', null, clean);
  return settings();
}

// ── public API ──

/** API keys and plans: paid accounts, today's busiest keys, and current bans / blocks. */
export async function apiAdmin() {
  const [accounts, busiest, [totals], banned] = await Promise.all([
    query(
      `SELECT a.user_id, a.plan, a.plan_until, u.wallet_address FROM api_accounts a JOIN users u ON u.id = a.user_id
       WHERE a.plan_until > UTC_TIMESTAMP() ORDER BY a.plan_until DESC LIMIT 100`
    ),
    query(
      `SELECT k.id, k.name, k.prefix, u.wallet_address, us.requests, us.limited FROM api_usage us
       JOIN api_keys k ON k.id = us.key_id JOIN users u ON u.id = k.user_id
       WHERE us.day = UTC_DATE() ORDER BY us.requests DESC LIMIT 20`
    ),
    query(
      `SELECT (SELECT COUNT(*) FROM api_keys WHERE revoked_at IS NULL) AS keys_active,
              (SELECT COALESCE(SUM(requests), 0) FROM api_usage WHERE day = UTC_DATE()) AS requests_today,
              (SELECT COALESCE(SUM(limited), 0) FROM api_usage WHERE day = UTC_DATE()) AS limited_today`
    ),
    apiBans(),
  ]);
  return {
    totals: { keys: num(totals.keys_active), requestsToday: num(totals.requests_today), limitedToday: num(totals.limited_today) },
    accounts: accounts.map((a) => ({ userId: String(a.user_id), wallet: a.wallet_address, plan: a.plan, until: a.plan_until })),
    busiest: busiest.map((k) => ({ id: k.id, name: k.name, prefix: k.prefix, wallet: k.wallet_address, requests: num(k.requests), limited: num(k.limited) })),
    ...banned,
  };
}

/** Ban or lift a ban on an API key (by id) or an IP address. */
export async function apiBanAction(admin, { kind, target, ban, reason }) {
  if (!['key', 'ip'].includes(kind) || typeof target !== 'string' || !target || target.length > 64) throw new AdminError('Bad request');
  if (ban) await apiBan(kind, target, reason);
  else await apiUnban(kind, target);
  await audit(admin, ban ? 'api_ban' : 'api_unban', target, { kind, reason: reason ?? null });
  return apiAdmin();
}
