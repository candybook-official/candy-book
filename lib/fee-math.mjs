// Pure fee maths, shared by the app and the tests. No I/O here.

/**
 * Decide the fee rate for one transaction.
 * A wallet is a holder when its token balance is worth at least the threshold in USD.
 */
export function computeFeeBps({ balanceUi, priceUsd, thresholdUsd, baseBps, holderBps }) {
  const balance = Number(balanceUi) || 0;
  const price = Number(priceUsd) || 0;
  // toPrecision(12) trims float noise so exactly $100 is never read as $99.999999.
  const valueUsd = Number((balance * price).toPrecision(12));
  const holder = price > 0 && valueUsd >= Number(thresholdUsd);
  const shortfallUsd = holder ? 0 : Math.max(0, Number(thresholdUsd) - valueUsd);
  return {
    holder,
    feeBps: holder ? Number(holderBps) : Number(baseBps),
    valueUsd,
    shortfallUsd,
  };
}

/**
 * Split a fee on an amount given in raw token units (BigInt).
 * Fee rounds down; the burn half takes any odd unit so treasury + burn === fee.
 */
export function splitFee(amountRaw, feeBps) {
  const amount = BigInt(amountRaw);
  const bps = BigInt(feeBps);
  if (amount < 0n) throw new Error('amount must be positive');
  if (bps < 0n || bps > 10000n) throw new Error('feeBps out of range');
  const fee = (amount * bps) / 10000n;
  const treasury = fee / 2n;
  const burn = fee - treasury;
  return { fee, treasury, burn, net: amount - fee };
}

/** USD price -> raw token amount at a given token price, rounded up so the payer never underpays. */
export function usdToRaw(usd, priceUsd, decimals) {
  if (!(priceUsd > 0)) throw new Error('price unavailable');
  const scale = 10 ** decimals;
  const exact = Number(((Number(usd) / Number(priceUsd)) * scale).toPrecision(15));
  return BigInt(Math.ceil(exact));
}
