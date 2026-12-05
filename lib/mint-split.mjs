// Splitting a payment between payout wallets (shared by mints and pool trades).

/** Splits `amount` by whole percentages; any rounding remainder goes to the first wallet. */
export function splitByPct(amount, payouts) {
  const parts = payouts.map((p) => ({ wallet: p.wallet, raw: (amount * BigInt(p.pct)) / 100n }));
  const used = parts.reduce((s, p) => s + p.raw, 0n);
  if (parts.length) parts[0].raw += amount - used;
  return parts.filter((p) => p.raw > 0n);
}
