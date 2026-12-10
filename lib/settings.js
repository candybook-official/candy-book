import { query } from './db';
import { serverConfig } from './config';

const TTL_MS = 30_000;
// On globalThis so the background workers (a separate copy of this module) see admin changes at once.
const holder = (globalThis.__cbSettings ??= { cache: { at: 0, value: null } });

// Fee settings: the settings table wins, env values are the fallback.
export async function getSettings() {
  const cache = holder.cache;
  if (cache.value && Date.now() - cache.at < TTL_MS) return cache.value;
  const d = serverConfig().defaults;
  const value = { discordUsdMonth: 10, raffleFeeUsd: 2, aiMultiplier: 3, aiMinTopupUsd: 25, aiCutoutModel: '', aiTrainerModel: '', aiUpscaleModel: '', aiWriterModel: 'google/gemini-2.5-flash', aiWriterMaxUsd: 0.05, ...d };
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
      if (k === 'ai_multiplier') value.aiMultiplier = Number(v);
      if (k === 'ai_min_topup_usd') value.aiMinTopupUsd = Number(v);
      if (k === 'ai_cutout_model') value.aiCutoutModel = String(v || '');
      if (k === 'ai_trainer_model') value.aiTrainerModel = String(v || '');
      if (k === 'ai_upscale_model') value.aiUpscaleModel = String(v || '');
      if (k === 'ai_writer_model' && v) value.aiWriterModel = String(v);
      if (k === 'ai_writer_max_usd' && Number(v) > 0) value.aiWriterMaxUsd = Number(v);
    }
  } catch {
    // DB not reachable: keep env defaults.
  }
  holder.cache = { at: Date.now(), value };
  return value;
}

/** Forget the cached settings (after an admin changes them). */
export function clearSettingsCache() {
  holder.cache = { at: 0, value: null };
}
