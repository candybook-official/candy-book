// Bonding-curve pricing (linear): the n-th NFT in circulation (counting from 0) costs
// start × (1 + step × n). With a $5 start and a 2% step: #1 $5.00, #2 $5.10, … #1000 $104.90.

export const DEFAULT_STEP_PCT = 2;
export const POOL_SHARE_BPS = 5000; // half of every curve purchase goes into the pool

/** Price in cents of the NFT at circulation index n (0-based). */
export function curvePriceCents(startCents, stepBps, n) {
  return Math.round(startCents * (1 + (stepBps / 10000) * Math.max(0, n)));
}

/** Example prices for the create form: first, middle and last NFT. */
export function curvePreview(startCents, stepBps, supply) {
  const last = Math.max(1, supply || 1000);
  return [
    { n: 1, cents: curvePriceCents(startCents, stepBps, 0) },
    { n: Math.ceil(last / 2), cents: curvePriceCents(startCents, stepBps, Math.ceil(last / 2) - 1) },
    { n: last, cents: curvePriceCents(startCents, stepBps, last - 1) },
  ];
}

/** The pool's half of a payment (rounded down; the creator's half gets the remainder). */
export const poolShare = (raw) => (BigInt(raw) * BigInt(POOL_SHARE_BPS)) / 10000n;
