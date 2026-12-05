import { tokenCa } from './config';

/*
 * Which DexScreener pair to chart for $CANDYBOOK. A pump.fun token trades on its bonding curve first
 * (dexId "pumpfun") and moves to a PumpSwap pool when it graduates (dexId "pumpswap"), so the pair is
 * looked up again every few minutes: once the PumpSwap pool exists the chart switches to it on its own.
 */

const TTL_MS = 5 * 60_000;
let cache = null;

function pick(pairs) {
  const sol = (pairs ?? []).filter((p) => p?.chainId === 'solana' && p.pairAddress);
  const byLiq = (a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0);
  return sol.filter((p) => p.dexId === 'pumpswap').sort(byLiq)[0] ?? sol.filter((p) => p.dexId === 'pumpfun')[0] ?? sol.sort(byLiq)[0] ?? null;
}

const DEX_NAMES = { pumpfun: 'pump.fun bonding curve', pumpswap: 'PumpSwap', raydium: 'Raydium', meteora: 'Meteora', orca: 'Orca' };

export async function chartPair() {
  if (!tokenCa) return null;
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  let value;
  try {
    const res = await fetch(`https://api.dexscreener.com/token-pairs/v1/solana/${tokenCa}`, { signal: AbortSignal.timeout(8000), cache: 'no-store' });
    const p = res.ok ? pick(await res.json()) : null;
    value = p
      ? { pair: p.pairAddress, dex: p.dexId, dexName: DEX_NAMES[p.dexId] ?? p.dexId, url: p.url || `https://dexscreener.com/solana/${p.pairAddress}` }
      : { pair: tokenCa, dex: null, dexName: null, url: `https://dexscreener.com/solana/${tokenCa}` }; // DexScreener opens the token's main pair
  } catch {
    if (cache) return cache.value; // keep the last good pair if DexScreener is slow
    value = { pair: tokenCa, dex: null, dexName: null, url: `https://dexscreener.com/solana/${tokenCa}` };
  }
  cache = { at: Date.now(), value };
  return value;
}
