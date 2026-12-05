/**
 * Exact token maths with bigints (ported from OF On Chain). Token amounts are always "raw" base
 * units (integers of the smallest unit, like lamports). USD prices are floats from the price API,
 * scaled to integers before any arithmetic so results are deterministic.
 */

const PRICE_SCALE = 10n ** 18n;
export const LAMPORTS_PER_SOL = 1_000_000_000n;

/** USD price -> integer with 18 decimals (enough for prices down to 1e-12). */
export function scalePrice(priceUsd) {
  if (!Number.isFinite(priceUsd) || priceUsd <= 0) throw new Error('Invalid price');
  const [whole, frac = ''] = priceUsd.toFixed(18).split('.');
  return BigInt(whole) * PRICE_SCALE + BigInt((frac + '0'.repeat(18)).slice(0, 18));
}

/** How many raw tokens cost `cents` at `priceUsd` (rounded up so a payment is never short). */
export function centsToRaw(cents, priceUsd, decimals) {
  if (!Number.isInteger(cents) || cents < 0) throw new Error('Invalid amount');
  const num = BigInt(cents) * 10n ** BigInt(decimals) * PRICE_SCALE;
  const den = 100n * scalePrice(priceUsd);
  return (num + den - 1n) / den;
}

/** USD -> lamports at a SOL price (rounded down). */
export function usdToLamports(usd, solPriceUsd) {
  if (!Number.isFinite(usd) || usd <= 0) throw new Error('Invalid amount');
  const cents = BigInt(Math.round(usd * 100));
  return (cents * LAMPORTS_PER_SOL * PRICE_SCALE) / (100n * scalePrice(solPriceUsd));
}

/** Raw -> human string with grouping, e.g. 1234567890000 (6 dp) -> "1,234,567.89". */
export function formatTokens(raw, decimals, maxFraction = 2) {
  const v = typeof raw === 'bigint' ? raw : BigInt(raw);
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  const frac = v % base;
  const fracStr = frac.toString().padStart(decimals, '0').slice(0, maxFraction).replace(/0+$/, '');
  return `${whole.toLocaleString('en-US')}${fracStr ? `.${fracStr}` : ''}`;
}

export function formatSol(lamports, maxFraction = 4) {
  return formatTokens(BigInt(lamports), 9, maxFraction);
}

/** Human decimal string ("12.5") -> raw units. Null when it isn't a valid amount. */
export function parseTokenAmount(input, decimals) {
  const s = String(input).trim().replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  if (frac.length > decimals) return null;
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt((frac + '0'.repeat(decimals)).slice(0, decimals) || '0');
}
