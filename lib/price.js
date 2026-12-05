import { serverConfig, tokenCa } from './config';
import { curvePriceUsd, poolPriceUsd } from './token-market';
import { jupiterQuote, JUP_SOL_MINT } from './jupiter';

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const TTL_MS = 10_000;
const cache = new Map();
const ok = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0;

async function trackerPrice(mint, apiKey) {
  if (!apiKey) throw new Error('SOLANA_TRACKER_API_KEY is not set');
  const res = await fetch(`https://data.solanatracker.io/price?token=${mint}`, {
    headers: { 'x-api-key': apiKey },
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Solana Tracker ${res.status}`);
  const price = Number((await res.json())?.price);
  if (!ok(price)) throw new Error('No price returned');
  return price;
}

async function cached(key, loader) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = await loader();
  cache.set(key, { at: Date.now(), value });
  return value;
}

async function solPrice(apiKey) {
  try {
    return await trackerPrice(SOL_MINT, apiKey);
  } catch {
    // What 1 SOL is worth in USDC on Jupiter
    const q = await jupiterQuote(SOL_MINT, USDC_MINT, 1_000_000_000n, 1);
    const usd = Number(q.outAmount) / 1e6;
    if (!ok(usd)) throw new Error('No SOL price');
    return usd;
  }
}

/*
 * Token price, tried in order (as in OF On Chain): Solana Tracker, then the chain itself
 * (bonding curve reserves, or the PumpSwap pool after graduation), then a small Jupiter quote.
 * Brand-new tokens often have no Solana Tracker price for a while; the others cover that.
 */
async function tokenPrice(apiKey, solUsd) {
  const failures = [];
  const sources = [
    ['tracker', () => trackerPrice(tokenCa, apiKey)],
    ['curve', () => curvePriceUsd(solUsd)],
    ['pool', () => poolPriceUsd(solUsd)],
    [
      'jupiter',
      async () => {
        const q = await jupiterQuote(JUP_SOL_MINT, tokenCa, 10_000_000n, 5);
        const { getTokenMeta } = await import('./token-market');
        const { decimals } = await getTokenMeta();
        return (0.01 / (Number(q.outAmount) / 10 ** decimals)) * solUsd;
      },
    ],
  ];
  for (const [name, get] of sources) {
    try {
      const p = await get();
      if (ok(p)) return p;
      failures.push(`${name}: bad price`);
    } catch (e) {
      failures.push(`${name}: ${e.message}`);
    }
  }
  throw new Error(`No token price (${failures.join('; ')})`);
}

export async function getPrices() {
  const cfg = serverConfig();
  if (cfg.priceMode === 'fixed') {
    return { token: cfg.fixedTokenPrice, sol: cfg.fixedSolPrice, mode: 'fixed' };
  }
  const sol = await cached('p:sol', () => solPrice(cfg.solanaTrackerKey));
  const token = tokenCa ? await cached(`p:${tokenCa}`, () => tokenPrice(cfg.solanaTrackerKey, sol)) : 0;
  return { token, sol, mode: 'live' };
}
