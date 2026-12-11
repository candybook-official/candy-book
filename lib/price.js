import { serverConfig, tokenCa } from './config';
import { curvePriceUsd, getTokenMeta, poolPriceUsd } from './token-market';
import { jupiterQuote, JUP_SOL_MINT } from './jupiter';
import { query } from './db';

/*
 * $CANDYBOOK and SOL prices in USD, from free sources only (Solana Tracker is kept for the graduation
 * monitor, whose free plan has very few calls a month).
 *
 * Token, tried in the order set in admin → Environment → Price sources (default):
 *   chain       the pump.fun bonding curve's reserves, or the PumpSwap pool after graduation (exact, free)
 *   dexscreener DexScreener's public API (the pair with the most liquidity)
 *   pumpfun     pump.fun's public coin API (market cap ÷ supply)
 *   jupiter     Jupiter's price API
 *   jupquote    a small Jupiter swap quote
 * SOL: Jupiter's price API, then DexScreener, CoinGecko, then a Jupiter SOL→USDC quote.
 *
 * Prices are only fetched when something asks for them (nothing polls in the background):
 *  - for a transaction, getPrices({ fresh: true }) uses a price at most 15 seconds old;
 *  - for showing a page, getPrices() reuses one up to 2 minutes old.
 * Concurrent requests share one lookup. If every source fails, the last good price is used while it's
 * still recent (5 minutes for transactions, 30 for pages), so a short outage doesn't fail payments.
 */

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const FRESH_MS = 15_000;
const VIEW_MS = 120_000;
const STALE_FRESH_MS = 5 * 60_000;
const STALE_VIEW_MS = 30 * 60_000;
const TIMEOUT_MS = 6000;

export const TOKEN_SOURCES = {
  chain: 'On-chain (pump.fun curve / PumpSwap pool)',
  dexscreener: 'DexScreener',
  pumpfun: 'pump.fun API',
  jupiter: 'Jupiter price API',
  jupquote: 'Jupiter swap quote',
};
export const DEFAULT_TOKEN_SOURCES = ['chain', 'dexscreener', 'pumpfun', 'jupiter', 'jupquote'];

const ok = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0;
const g = globalThis;
const P = (g.__cbPrices ??= {
  cache: new Map(),
  inflight: new Map(),
  order: null,
});

async function getJson(url, headers = {}) {
  const res = await fetch(url, {
    headers: { Accept: 'application/json', ...headers },
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// ── sources ──

function jupPriceUrl(ids) {
  return process.env.JUPITER_API_KEY ? `https://api.jup.ag/price/v3?ids=${ids}` : `https://lite-api.jup.ag/price/v3?ids=${ids}`;
}
async function jupiterPrice(mint) {
  const j = await getJson(jupPriceUrl(mint), process.env.JUPITER_API_KEY ? { 'x-api-key': process.env.JUPITER_API_KEY } : {});
  const p = Number(j?.[mint]?.usdPrice ?? j?.data?.[mint]?.price);
  if (!ok(p)) throw new Error('no price');
  return p;
}

/** The pair with the most liquidity where this token is the base, by DexScreener. */
async function dexscreenerPrice(mint, quoteSymbols = null) {
  const pairs = await getJson(`https://api.dexscreener.com/tokens/v1/solana/${mint}`);
  const list = (Array.isArray(pairs) ? pairs : (pairs?.pairs ?? []))
    .filter((p) => p?.baseToken?.address === mint && ok(Number(p.priceUsd)))
    .filter((p) => !quoteSymbols || quoteSymbols.includes(String(p?.quoteToken?.symbol || '').toUpperCase()))
    .sort((a, b) => Number(b?.liquidity?.usd ?? 0) - Number(a?.liquidity?.usd ?? 0));
  if (!list.length) throw new Error('no pairs');
  return Number(list[0].priceUsd);
}

async function pumpfunPrice(mint) {
  const c = await getJson(`https://frontend-api-v3.pump.fun/coins/${mint}`);
  const mcap = Number(c?.usd_market_cap);
  const supplyRaw = Number(c?.total_supply);
  if (!ok(mcap) || !ok(supplyRaw)) throw new Error('no market cap');
  const { decimals } = await getTokenMeta();
  const p = mcap / (supplyRaw / 10 ** decimals);
  if (!ok(p)) throw new Error('bad price');
  return p;
}

async function chainPrice(solUsd) {
  try {
    return await curvePriceUsd(solUsd);
  } catch (e) {
    if (!/curve complete|no bonding curve/.test(e.message)) throw e;
    return poolPriceUsd(solUsd); // graduated: the PumpSwap pool
  }
}

async function jupQuotePrice(solUsd) {
  const q = await jupiterQuote(JUP_SOL_MINT, tokenCa, 10_000_000n, 5);
  const { decimals } = await getTokenMeta();
  return (0.01 / (Number(q.outAmount) / 10 ** decimals)) * solUsd;
}

const TOKEN_LOADERS = {
  chain: (sol) => chainPrice(sol),
  dexscreener: () => dexscreenerPrice(tokenCa),
  pumpfun: () => pumpfunPrice(tokenCa),
  jupiter: () => jupiterPrice(tokenCa),
  jupquote: (sol) => jupQuotePrice(sol),
};

const SOL_LOADERS = [
  ['jupiter', () => jupiterPrice(SOL_MINT)],
  ['dexscreener', () => dexscreenerPrice(SOL_MINT, ['USDC', 'USDT'])],
  [
    'coingecko',
    async () => {
      const j = await getJson('https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd');
      const p = Number(j?.solana?.usd);
      if (!ok(p)) throw new Error('no price');
      return p;
    },
  ],
  [
    'jupquote',
    async () => {
      const q = await jupiterQuote(SOL_MINT, USDC_MINT, 1_000_000_000n, 1);
      return Number(q.outAmount) / 1e6;
    },
  ],
];

async function firstGood(sources) {
  const failures = [];
  for (const [name, get] of sources) {
    try {
      const p = await get();
      if (ok(p)) return { price: p, source: name };
      failures.push(`${name}: bad price`);
    } catch (e) {
      failures.push(`${name}: ${e.message}`);
    }
  }
  throw new Error(failures.join('; '));
}

// ── order (admin) ──

/** The token price sources in the order they're tried (admin → Environment). */
export async function tokenSourceOrder() {
  if (P.order && Date.now() - P.order.at < 60_000) return P.order.value;
  let value = DEFAULT_TOKEN_SOURCES;
  try {
    const rows = await query("SELECT v FROM settings WHERE k = 'price_sources'");
    const saved = JSON.parse(rows[0]?.v || 'null');
    if (Array.isArray(saved)) {
      const clean = saved.filter((s) => s in TOKEN_SOURCES);
      if (clean.length) value = clean;
    }
  } catch {
    value = P.order?.value ?? DEFAULT_TOKEN_SOURCES;
  }
  P.order = { value, at: Date.now() };
  return value;
}

export async function setTokenSourceOrder(list) {
  const clean = [...new Set((Array.isArray(list) ? list : []).map(String))].filter((s) => s in TOKEN_SOURCES);
  if (!clean.length) throw new Error('Keep at least one price source on');
  await query("INSERT INTO settings (k, v) VALUES ('price_sources', ?) ON DUPLICATE KEY UPDATE v = VALUES(v)", [JSON.stringify(clean)]);
  P.order = { value: clean, at: Date.now() };
  P.cache.delete(`t:${tokenCa}`);
  return clean;
}

// ── cache ──

/** A cached value no older than maxAge; otherwise loads it once (shared by everyone asking at the same time). */
async function cachedPrice(key, maxAge, staleMax, load) {
  const hit = P.cache.get(key);
  if (hit && Date.now() - hit.at < maxAge) return hit.value;
  let job = P.inflight.get(key);
  if (!job) {
    job = load()
      .then((value) => {
        P.cache.set(key, { value, at: Date.now() });
        return value;
      })
      .finally(() => P.inflight.delete(key));
    P.inflight.set(key, job);
  }
  try {
    return await job;
  } catch (e) {
    if (hit && Date.now() - hit.at < staleMax) {
      console.warn(`[price] ${key}: every source failed, using the price from ${Math.round((Date.now() - hit.at) / 1000)}s ago (${e.message})`);
      return hit.value;
    }
    throw new Error(`No price right now (${e.message})`);
  }
}

/**
 * { token, sol, mode }. Pass { fresh: true } when the price decides what someone pays or gets
 * (a mint, a buy, a sale, a bid, a top-up); pages and balances use the 2-minute price.
 */
export async function getPrices({ fresh = false } = {}) {
  const cfg = serverConfig();
  if (cfg.priceMode === 'fixed') {
    return {
      token: cfg.fixedTokenPrice,
      sol: cfg.fixedSolPrice,
      mode: 'fixed',
    };
  }
  const maxAge = fresh ? FRESH_MS : VIEW_MS;
  const staleMax = fresh ? STALE_FRESH_MS : STALE_VIEW_MS;
  const sol = await cachedPrice('sol', maxAge, staleMax, async () => (await firstGood(SOL_LOADERS)).price);
  const token = tokenCa
    ? await cachedPrice(`t:${tokenCa}`, maxAge, staleMax, async () => {
        const order = await tokenSourceOrder();
        return (await firstGood(order.map((id) => [id, () => TOKEN_LOADERS[id](sol)]))).price;
      })
    : 0;
  return { token, sol, mode: 'live' };
}

/** Admin "Test price sources": asks every source once (no cache) and shows what each said. */
export async function testPriceSources() {
  const time = async (get) => {
    const t = Date.now();
    try {
      const usd = await get();
      return ok(usd) ? { ok: true, usd, ms: Date.now() - t } : { ok: false, error: 'bad price', ms: Date.now() - t };
    } catch (e) {
      return { ok: false, error: e.message, ms: Date.now() - t };
    }
  };
  const sol = [];
  for (const [id, get] of SOL_LOADERS) sol.push({ id, ...(await time(get)) });
  const solUsd = sol.find((s) => s.ok)?.usd ?? 0;
  const token = [];
  if (tokenCa)
    for (const id of Object.keys(TOKEN_SOURCES))
      token.push({
        id,
        label: TOKEN_SOURCES[id],
        ...(await time(() => TOKEN_LOADERS[id](solUsd))),
      });
  return { sol, token, order: await tokenSourceOrder() };
}
