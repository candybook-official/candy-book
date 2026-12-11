import { PublicKey } from '@solana/web3.js';
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, unpackMint } from '@solana/spl-token';
import { bondingCurvePda, PUMP_SDK } from '@pump-fun/pump-sdk';
import { canonicalPumpPoolPda, isSolLikeQuoteMint, PUMP_AMM_PROGRAM_ID, PUMP_AMM_SDK } from '@pump-fun/pump-sdk/swap';
import { jupiterCanTrade } from './jupiter';
import { getConnection } from './solana';
import { query } from './db';
import { serverConfig, tokenCa, tokenSymbol } from './config';

/*
 * Where $CANDYBOOK trades (ported from OF On Chain, with its graduation monitor):
 *  - "curve":     still on the pump.fun bonding curve
 *  - "amm":       graduated; its SOL-paired PumpSwap pool
 *  - "jupiter":   graduated, but no SOL PumpSwap pool we can use: Jupiter routes it
 *  - "migrating": curve just completed, no market yet (seconds)
 *  - "unknown":   not a pump.fun coin and no route anywhere
 * Before graduation the route is re-checked on-chain (cached a few seconds) so a trade never goes
 * to a finished curve. Graduation is saved in the settings table, per mint, and never re-checked.
 *
 * Admins can also pin the route by hand (admin → Environment): "curve" (pump.fun) or "amm" (PumpSwap).
 * The graduation monitor reads the market cap from the bonding curve on-chain (Solana Tracker only as a
 * capped backup), faster near graduation, and confirms on-chain; it stops by itself once the coin graduates, and admins can stop / start it.
 */

const g = globalThis;
const S = (g.__cbMarket ??= { meta: null, route: null, graduated: null, gradRoute: null, pool: null });
S.override ??= null; // { value: 'auto' | 'curve' | 'amm', at }
S.market ??= null; // { priceUsd, mcapUsd, at } from the monitor
S.monitor ??= { running: false, timer: null, gen: 0, nextCheckSec: null, lastCheckAt: null, lastError: null };
S.paused ??= null;

async function readSetting(k) {
  const rows = await query('SELECT v FROM settings WHERE k = ?', [k]);
  return rows[0]?.v ?? null;
}
async function writeSetting(k, v) {
  await query('INSERT INTO settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [k, v]);
}

async function isGraduated() {
  if (S.graduated === null) {
    S.graduated = !!tokenCa && (await readSetting('token_graduated_mint')) === tokenCa;
    if (S.graduated) {
      S.gradRoute = (await readSetting('token_graduated_route')) === 'jupiter' ? 'jupiter' : 'amm';
      try {
        const p = JSON.parse((await readSetting('token_pool')) || 'null');
        S.pool = p && p.mint === tokenCa ? { address: p.address, quoteMint: p.quoteMint } : null;
      } catch {
        S.pool = null;
      }
    }
  }
  return S.graduated;
}

async function markGraduated(route, pool) {
  S.graduated = true;
  S.gradRoute = route;
  S.pool = pool;
  S.route = { value: route, at: Date.now() };
  await writeSetting('token_graduated_mint', tokenCa);
  await writeSetting('token_graduated_route', route);
  await writeSetting('token_pool', pool ? JSON.stringify({ ...pool, mint: tokenCa }) : '');
  await writeSetting('token_graduated_at', new Date().toISOString());
  console.log(`[token] ${tokenCa} graduated: trades go to ${route === 'amm' ? `PumpSwap pool ${pool?.address}` : 'Jupiter'}`);
}

/** Mint facts (decimals, token program). Symbol comes from TOKEN_SYMBOL. */
export async function getTokenMeta() {
  if (!tokenCa) throw new Error('Token contract address is not set');
  if (S.meta && S.meta.value.mint === tokenCa && Date.now() - S.meta.at < 6 * 3600_000) return S.meta.value;
  const mint = new PublicKey(tokenCa);
  const info = await getConnection().getAccountInfo(mint);
  if (!info) throw new Error('Token mint not found on-chain (check TOKEN_CA and the cluster)');
  if (!info.owner.equals(TOKEN_PROGRAM_ID) && !info.owner.equals(TOKEN_2022_PROGRAM_ID)) {
    throw new Error("TOKEN_CA isn't a token mint");
  }
  const decimals = unpackMint(mint, info, info.owner).decimals;
  const value = { mint: tokenCa, symbol: tokenSymbol, decimals, tokenProgram: info.owner.toBase58() };
  S.meta = { value, at: Date.now() };
  return value;
}

/** Base mint sits after discriminator (8) + pool_bump (1) + index (2) + creator (32) in a PumpSwap pool. */
const POOL_BASE_MINT_OFFSET = 43;

async function readPool(address) {
  const info = await getConnection().getAccountInfo(address);
  if (!info || !info.owner.equals(PUMP_AMM_PROGRAM_ID)) return null;
  try {
    const pool = PUMP_AMM_SDK.decodePool(info);
    return { address: address.toBase58(), quoteMint: pool.quoteMint.toBase58(), solLike: isSolLikeQuoteMint(pool.quoteMint) };
  } catch {
    return null;
  }
}

/** The coin's PumpSwap pool: canonical pool for the curve's quote mint, canonical SOL pool, then an on-chain search. */
export async function findPumpPool(mint, curveQuoteMint) {
  const tried = new Set();
  const found = [];
  const tryKey = async (key) => {
    const k = key.toBase58();
    if (tried.has(k)) return;
    tried.add(k);
    const p = await readPool(key).catch(() => null);
    if (p) found.push(p);
  };
  if (curveQuoteMint) await tryKey(canonicalPumpPoolPda(mint, curveQuoteMint));
  await tryKey(canonicalPumpPoolPda(mint));
  if (found.some((p) => p.solLike)) return found.find((p) => p.solLike);
  try {
    const accounts = await getConnection().getProgramAccounts(PUMP_AMM_PROGRAM_ID, {
      commitment: 'confirmed',
      filters: [{ memcmp: { offset: POOL_BASE_MINT_OFFSET, bytes: mint.toBase58() } }],
      dataSlice: { offset: 0, length: 0 },
    });
    for (const a of accounts.slice(0, 10)) await tryKey(a.pubkey);
  } catch {
    // some RPCs don't allow program-wide searches
  }
  return found.find((p) => p.solLike) ?? found[0] ?? null;
}

async function checkRouteOnChain() {
  const mint = new PublicKey(tokenCa);
  const curveInfo = await getConnection().getAccountInfo(bondingCurvePda(mint));
  const curve = curveInfo ? PUMP_SDK.decodeBondingCurveNullable(curveInfo) : null;
  if (curve && !curve.complete) return { route: 'curve', pool: null };
  const quote = curve?.quoteMint && !curve.quoteMint.equals(PublicKey.default) ? curve.quoteMint : null;
  const pool = await findPumpPool(mint, quote);
  if (pool?.solLike) return { route: 'amm', pool: { address: pool.address, quoteMint: pool.quoteMint } };
  if (await jupiterCanTrade(mint.toBase58()))
    return { route: 'jupiter', pool: pool ? { address: pool.address, quoteMint: pool.quoteMint } : null };
  return { route: curve?.complete ? 'migrating' : 'unknown', pool: null };
}

// ── manual route (admin) ──

export const ROUTE_OVERRIDES = ['auto', 'curve', 'amm'];

/** The route an admin pinned: 'auto' (detect), 'curve' (pump.fun) or 'amm' (PumpSwap). */
export async function routeOverride() {
  if (!S.override || Date.now() - S.override.at > 10_000) {
    let v = 'auto';
    try {
      const raw = await readSetting('token_route_override');
      // Pinned for this mint only: a new token address starts on "auto" again.
      const [mint, route] = String(raw || '').split(':');
      if (mint === tokenCa && ROUTE_OVERRIDES.includes(route)) v = route;
    } catch {
      v = S.override?.value ?? 'auto';
    }
    S.override = { value: v, at: Date.now() };
  }
  return S.override.value;
}

/** Pin buys and sells to the pump.fun curve or the PumpSwap pool, or go back to detecting it. */
export async function setRouteOverride(value) {
  if (!ROUTE_OVERRIDES.includes(value)) throw new Error('Pick auto, pump.fun or PumpSwap');
  if (!tokenCa) throw new Error('Set the token address first');
  if (value === 'amm') {
    const pool = await findPumpPool(new PublicKey(tokenCa), null);
    if (!pool) throw new Error('No PumpSwap pool found for this token yet');
    if (!pool.solLike) throw new Error("This token's PumpSwap pool isn't paired with SOL");
    S.pool = { address: pool.address, quoteMint: pool.quoteMint };
  }
  if (value === 'curve') {
    const info = await getConnection().getAccountInfo(bondingCurvePda(new PublicKey(tokenCa)));
    const curve = info ? PUMP_SDK.decodeBondingCurveNullable(info) : null;
    if (!curve) throw new Error('No pump.fun bonding curve found for this token');
    if (curve.complete) throw new Error('The bonding curve is complete (graduated): trades would fail on pump.fun');
  }
  await writeSetting('token_route_override', `${tokenCa}:${value}`);
  S.override = { value, at: Date.now() };
  S.route = null;
  return value;
}

/** Where buys and sells go right now. */
export async function getRoute(maxAgeSec = 5) {
  if (!tokenCa) return 'unknown';
  const pinned = await routeOverride();
  if (pinned === 'curve') return 'curve';
  if (pinned === 'amm') {
    if (!S.pool) {
      const pool = await findPumpPool(new PublicKey(tokenCa), null);
      if (pool) S.pool = { address: pool.address, quoteMint: pool.quoteMint };
    }
    if (S.pool) return 'amm';
  }
  if (await isGraduated()) {
    if (S.gradRoute === 'amm' && S.pool) return 'amm';
    if (S.gradRoute === 'jupiter' && S.route && Date.now() - S.route.at < 600_000) return 'jupiter';
  }
  if (S.route && Date.now() - S.route.at < maxAgeSec * 1000 && S.route.value !== 'amm') return S.route.value;
  const { route, pool } = await checkRouteOnChain();
  S.route = { value: route, at: Date.now() };
  if (route === 'amm' || route === 'jupiter') await markGraduated(route, pool);
  else if (S.graduated && S.gradRoute) {
    // Was graduated but nothing answers now (RPC hiccup): keep the saved route
    S.route = { value: S.gradRoute, at: Date.now() - 540_000 };
    return S.gradRoute;
  }
  return route;
}

/** The PumpSwap pool to trade with (route "amm"). */
export async function getPumpPool() {
  if ((await routeOverride()) === 'amm' && S.pool) return S.pool;
  if ((await isGraduated()) && S.pool) return S.pool;
  await getRoute(0);
  return S.pool;
}

/** Forget the saved route and look again (after a failed trade). */
export async function recheckRoute() {
  S.route = null;
  const before = S.gradRoute;
  S.gradRoute = null;
  const r = await getRoute(0).catch(() => null);
  if (before && r !== 'amm' && r !== 'jupiter') {
    S.gradRoute = before;
    return before;
  }
  return r ?? 'unknown';
}

// ── on-chain prices ──
const bnNum = (v) => Number(v.toString());

/** Price and market cap from the bonding curve's virtual reserves (SOL-paired curves). */
export async function curvePriceUsd(solUsd) {
  const { decimals } = await getTokenMeta();
  const mint = new PublicKey(tokenCa);
  const info = await getConnection().getAccountInfo(bondingCurvePda(mint));
  const curve = info ? PUMP_SDK.decodeBondingCurveNullable(info) : null;
  if (!curve) throw new Error('no bonding curve');
  if (curve.complete) throw new Error('curve complete');
  if (curve.quoteMint && !isSolLikeQuoteMint(curve.quoteMint)) throw new Error("curve isn't paired with SOL");
  const vTok = bnNum(curve.virtualTokenReserves) / 10 ** decimals;
  const vSol = bnNum(curve.virtualQuoteReserves) / 1e9;
  if (!(vTok > 0) || !(vSol > 0)) throw new Error('empty curve');
  return (vSol / vTok) * solUsd;
}

/** Price from the PumpSwap pool's balances (SOL-paired pools). */
export async function poolPriceUsd(solUsd) {
  const { decimals } = await getTokenMeta();
  const mint = new PublicKey(tokenCa);
  const pool = S.pool ?? (await findPumpPool(mint, null));
  if (!pool) throw new Error('no pool');
  const info = await getConnection().getAccountInfo(new PublicKey(pool.address));
  if (!info) throw new Error('pool gone');
  const p = PUMP_AMM_SDK.decodePool(info);
  if (!isSolLikeQuoteMint(p.quoteMint)) throw new Error("pool isn't paired with SOL");
  const [base, quote] = await Promise.all([
    getConnection().getTokenAccountBalance(p.poolBaseTokenAccount),
    getConnection().getTokenAccountBalance(p.poolQuoteTokenAccount),
  ]);
  const tok = Number(base.value.amount) / 10 ** decimals;
  const sol = Number(quote.value.amount) / 1e9;
  if (!(tok > 0) || !(sol > 0)) throw new Error('empty pool');
  return (sol / tok) * solUsd;
}

// ── graduation monitor ──

const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
const T = () => ({
  watchMcapUsd: num(process.env.TOKEN_WATCH_MCAP_USD, 20_000),
  closeMcapUsd: num(process.env.TOKEN_CLOSE_MCAP_USD, 25_000),
  pollFarSec: num(process.env.TOKEN_POLL_FAR_SEC, 120),
  pollWatchSec: num(process.env.TOKEN_POLL_WATCH_SEC, 30),
  pollCloseSec: num(process.env.TOKEN_POLL_CLOSE_SEC, 5),
});

/** Seconds until the next check for a market cap. */
export function nextDelaySec(mcap) {
  const t = T();
  if (mcap === null) return t.pollWatchSec;
  if (mcap >= t.closeMcapUsd) return t.pollCloseSec;
  if (mcap >= t.watchMcapUsd) return t.pollWatchSec;
  return t.pollFarSec;
}

/** The monitor only runs for a real market: mainnet and a token address (Solana Tracker is only its backup). */
const monitorEnabled = () => Boolean(tokenCa) && serverConfig().tradeMode === 'market';

async function isPaused() {
  if (S.paused === null) {
    try {
      const v = await readSetting('token_monitor_paused_at');
      S.paused = v && Number.isFinite(Number(v)) ? { at: Number(v) } : false;
    } catch {
      return false; // database unreachable: read it again next time
    }
  }
  return S.paused !== false;
}

// ── market cap readings for the monitor ──
// On-chain first (the bonding curve's reserves: free, exact). Solana Tracker only when the chain can't be
// read, and never more than TOKEN_TRACKER_MONTHLY calls a calendar month (default 1,500; the free plan has 2,000).
const trackerBudget = () => num(process.env.TOKEN_TRACKER_MONTHLY, 1500);
const monthKey = () => new Date().toISOString().slice(0, 7);
S.trackerCalls ??= null; // { month, count }
S.supply ??= null; // { mint, value, at } whole tokens

async function trackerCallsThisMonth() {
  const month = monthKey();
  if (S.trackerCalls?.month === month) return S.trackerCalls.count;
  let count = 0;
  try {
    const [m, c] = String((await readSetting('tracker_calls')) || '').split(':');
    if (m === month) count = Number(c) || 0;
  } catch {}
  S.trackerCalls = { month, count };
  return count;
}

async function countTrackerCall() {
  const count = (await trackerCallsThisMonth()) + 1;
  S.trackerCalls = { month: monthKey(), count };
  await writeSetting('tracker_calls', `${monthKey()}:${count}`).catch(() => {});
}

async function trackerMarket() {
  if (!serverConfig().solanaTrackerKey) throw new Error('chain unreadable and no Solana Tracker key');
  if ((await trackerCallsThisMonth()) >= trackerBudget()) throw new Error(`chain unreadable and the Solana Tracker monthly limit (${trackerBudget()} calls) is used up`);
  await countTrackerCall();
  const res = await fetch(`https://data.solanatracker.io/price?token=${tokenCa}`, {
    headers: { 'x-api-key': serverConfig().solanaTrackerKey },
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Solana Tracker ${res.status}`);
  const j = await res.json();
  const price = Number(j?.price);
  const mcap = Number(j?.marketCap);
  S.market = { priceUsd: price > 0 ? price : null, mcapUsd: mcap > 0 ? mcap : null, at: Date.now(), source: 'Solana Tracker' };
  return S.market;
}

/** Price and market cap from the bonding curve (no API calls; the SOL price comes from the shared price cache). */
async function chainMarket() {
  const { getPrices } = await import('./price');
  const { sol } = await getPrices();
  const price = await curvePriceUsd(sol);
  if (!S.supply || S.supply.mint !== tokenCa || Date.now() - S.supply.at > 3600_000) {
    const r = await getConnection().getTokenSupply(new PublicKey(tokenCa));
    S.supply = { mint: tokenCa, value: Number(r.value.uiAmount), at: Date.now() };
  }
  const mcap = price * S.supply.value;
  S.market = { priceUsd: price, mcapUsd: mcap > 0 ? mcap : null, at: Date.now(), source: 'on-chain' };
  return S.market;
}

async function readMarket() {
  try {
    return await chainMarket();
  } catch (e) {
    if (/curve complete/.test(e.message)) return { priceUsd: null, mcapUsd: null }; // graduating: the on-chain route check decides
    return trackerMarket();
  }
}

/** One check. `gen` identifies one run: a check still in flight from before a stop/start ends quietly. */
async function tick(gen) {
  const m = S.monitor;
  if (gen !== m.gen) return;
  m.timer = null;
  let delay = T().pollWatchSec;
  try {
    if ((await isPaused()) || (await isGraduated())) {
      m.running = false;
      m.nextCheckSec = null;
      return;
    }
    const p = await readMarket();
    m.lastCheckAt = Date.now();
    m.lastError = null;
    delay = nextDelaySec(p.mcapUsd);
    // Near graduation (or market cap unknown): confirm on-chain, which is what actually decides.
    if (p.mcapUsd === null || p.mcapUsd >= T().watchMcapUsd) {
      S.route = null;
      const route = await getRoute(0);
      if ((await isGraduated()) || route === 'amm' || route === 'jupiter') {
        m.running = false;
        m.nextCheckSec = null;
        return;
      }
      if (route === 'migrating') delay = Math.min(delay, T().pollCloseSec);
    }
  } catch (e) {
    m.lastError = e.message;
    m.lastCheckAt = Date.now();
  }
  if (gen !== m.gen) return;
  if (S.paused) {
    m.running = false;
    m.nextCheckSec = null;
    return;
  }
  m.nextCheckSec = delay;
  m.timer = setTimeout(() => void tick(gen), delay * 1000);
  m.timer.unref?.();
}

/** Starts the monitor once per server process (no-op when stopped by an admin or after graduation). */
export function ensureTokenMonitor() {
  if (!monitorEnabled() || S.monitor.running) return;
  S.monitor.running = true;
  const gen = (S.monitor.gen += 1);
  void (async () => {
    if (await isPaused().catch(() => false)) {
      S.monitor.running = false;
      return;
    }
    try {
      // Catch a coin that graduated while the server was down, then start polling.
      if (!(await isGraduated())) await getRoute(0);
    } catch (e) {
      S.monitor.lastError = e.message;
    }
    if (gen !== S.monitor.gen) return;
    if (S.graduated || S.paused) {
      S.monitor.running = false;
      return;
    }
    void tick(gen);
  })();
}

/** Admin "Stop": no more polling (each trade still checks the chain itself). Kept across restarts. */
export async function pauseTokenMonitor() {
  S.monitor.gen += 1; // ends the running loop, including a check in flight
  if (S.monitor.timer) clearTimeout(S.monitor.timer);
  S.monitor.timer = null;
  S.monitor.running = false;
  S.monitor.nextCheckSec = null;
  const at = Date.now();
  S.paused = { at };
  await writeSetting('token_monitor_paused_at', String(at));
  console.log('[token] graduation monitor stopped from the admin panel');
}

/** Admin "Start": poll again. */
export async function resumeTokenMonitor() {
  S.paused = false;
  await writeSetting('token_monitor_paused_at', '');
  console.log('[token] graduation monitor started from the admin panel');
  ensureTokenMonitor();
}

/** Everything the route depends on, for the admin panel. Also re-detects (and saves) the route. */
export async function diagnoseMarket() {
  if (!tokenCa) throw new Error('No token address set');
  const lines = [];
  const mint = new PublicKey(tokenCa);
  const curveKey = bondingCurvePda(mint);
  const curveInfo = await getConnection().getAccountInfo(curveKey);
  const curve = curveInfo ? PUMP_SDK.decodeBondingCurveNullable(curveInfo) : null;
  lines.push(`bonding curve ${curveKey.toBase58()}: ${!curveInfo ? 'none' : curve ? (curve.complete ? 'complete (graduated)' : 'trading') : 'unreadable'}`);
  const quote = curve?.quoteMint && !curve.quoteMint.equals(PublicKey.default) ? curve.quoteMint : null;
  const pool = await findPumpPool(mint, quote);
  lines.push(pool ? `PumpSwap pool: ${pool.address}${pool.solLike ? ' (SOL)' : ` (quote ${pool.quoteMint})`}` : 'PumpSwap pool: not found');
  lines.push(`Jupiter can trade it: ${(await jupiterCanTrade(mint.toBase58())) ? 'yes' : 'no'}`);
  const pinned = await routeOverride();
  const route = pinned === 'auto' ? await recheckRoute() : await getRoute(0);
  lines.push(`using: ${route}${pinned !== 'auto' ? ' (set by hand)' : ''}${route === 'amm' && S.pool ? ` · pool ${S.pool.address}` : ''}`);
  return { route, lines };
}

/** State for the admin panel. */
export async function marketSnapshot() {
  ensureTokenMonitor();
  const enabled = monitorEnabled();
  const graduated = tokenCa ? await isGraduated().catch(() => false) : false;
  const paused = enabled ? await isPaused().catch(() => false) : false;
  const override = tokenCa ? await routeOverride().catch(() => 'auto') : 'auto';
  let route = 'unknown';
  if (tokenCa) route = override !== 'auto' ? override : graduated ? (S.gradRoute ?? 'amm') : (S.route?.value ?? 'unknown');
  return {
    mint: tokenCa || null,
    route,
    override,
    graduated,
    graduatedAt: graduated ? await readSetting('token_graduated_at').catch(() => null) : null,
    pool: S.pool,
    priceUsd: S.market?.priceUsd ?? null,
    mcapUsd: S.market?.mcapUsd ?? null,
    fetchedAt: S.market?.at ?? null,
    marketSource: S.market?.source ?? null,
    trackerCalls: await trackerCallsThisMonth().catch(() => null),
    trackerBudget: trackerBudget(),
    monitor: {
      enabled,
      running: S.monitor.running,
      paused,
      pausedAt: S.paused ? S.paused.at : null,
      nextCheckSec: S.monitor.nextCheckSec,
      lastCheckAt: S.monitor.lastCheckAt,
      lastError: S.monitor.lastError,
      watchMcapUsd: T().watchMcapUsd,
      closeMcapUsd: T().closeMcapUsd,
    },
  };
}
