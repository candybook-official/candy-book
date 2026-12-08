import { query } from './db';
import { serverConfig } from './config';

const TTL_MS = 30_000;
let cache = { at: 0, value: null };

// Fee settings: the settings table wins, env values are the fallback.
export async function getSettings() {
  if (cache.value && Date.now() - cache.at < TTL_MS) return cache.value;
  const d = serverConfig().defaults;
  const value = { discordUsdMonth: 10, raffleFeeUsd: 2, ...d };
  try {
    const rows = await query('SELECT k, v FROM settings');
    for (const { k, v } of rows) {
      if (k === 'fee_bps') value.feeBps = Number(v);
      if (k === 'holder_fee_bps') value.holderFeeBps = Number(v);
      if (k === 'holder_threshold_usd') value.holderThresholdUsd = Number(v);
      if (k === 'launch_fee_usd') value.launchFeeUsd = Number(v);
      if (k === 'api_builder_usd') value.apiBuilderUsd = Number(v);
      if (k === 'api_pro_usd') value.apiProUsd = Number(v);
      if (k === 'discord_usd_month') value.discordUsdMonth = Number(v);
      if (k === 'raffle_fee_usd') value.raffleFeeUsd = Number(v);
    }
  } catch {
    // DB not reachable: keep env defaults.
  }
  cache = { at: Date.now(), value };
  return value;
}

/** Forget the cached settings (after an admin changes them). */
export function clearSettingsCache() {
  cache = { at: 0, value: null };
}
