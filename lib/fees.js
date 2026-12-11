import { PublicKey } from '@solana/web3.js';
import { computeFeeBps } from './fee-math.mjs';
import { getTokenBalance } from './solana';
import { getPrices } from './price';
import { getSettings } from './settings';
import { tokenCa } from './config';

// Live holder check. Called fresh for EVERY transaction: balance is never cached,
// so the discount switches on or off the moment a wallet's holdings change.
// The price is at most 15s old for a transaction; the fee shown on the wallet page uses the 2-minute one.
export async function quoteFee(owner, { fresh = true } = {}) {
  if (!tokenCa) throw new Error('Token contract address is not set');
  const [settings, prices, balance] = await Promise.all([
    getSettings(),
    getPrices({ fresh }),
    getTokenBalance(owner, new PublicKey(tokenCa)),
  ]);
  const result = computeFeeBps({
    balanceUi: balance.ui,
    priceUsd: prices.token,
    thresholdUsd: settings.holderThresholdUsd,
    baseBps: settings.feeBps,
    holderBps: settings.holderFeeBps,
  });
  return {
    wallet: owner.toBase58(),
    ...result,
    balance: balance.ui,
    tokenPriceUsd: prices.token,
    thresholdUsd: settings.holderThresholdUsd,
    baseBps: settings.feeBps,
    holderBps: settings.holderFeeBps,
    checkedAt: new Date().toISOString(),
  };
}
