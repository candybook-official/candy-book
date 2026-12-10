import { query } from '../db';
import { clearSettingsCache, getSettings } from '../settings';
import { getTokenMeta } from '../token-market';
import { getPrices } from '../price';
import { formatTokens } from '../token-math.mjs';
import { aiVaultPublicKey } from '../keys';
import { getLamports, getTokenRaw } from '../solana';
import { AiError } from './errors';
import { adminModels, getModel, syncStatus } from './catalog';
import { creditTotals } from './credits';
import { providerConfigured } from './fal';

/* Admin → AI generator: models on/off, the price multiplier, the smallest top-up, the AI writer and the AI vault. */

async function vault() {
  let address;
  try {
    address = aiVaultPublicKey().toBase58();
  } catch (e) {
    return { address: null, error: e.message };
  }
  try {
    const [meta, prices] = await Promise.all([getTokenMeta(), getPrices()]);
    const [raw, lamports] = await Promise.all([getTokenRaw(address, meta.mint, meta.tokenProgram), getLamports(address)]);
    const tokens = Number(raw) / 10 ** meta.decimals;
    return { address, tokens: formatTokens(raw, meta.decimals, 2), symbol: meta.symbol, usd: tokens * prices.token, sol: Number(lamports) / 1e9 };
  } catch {
    return { address, error: "Couldn't read the balance right now" };
  }
}

export async function aiAdmin(filters = {}) {
  const s = await getSettings();
  const [models, totals, v, [jobs]] = await Promise.all([
    adminModels(filters),
    creditTotals(),
    vault(),
    query(
      `SELECT SUM(status = 'QUEUED') AS queued, SUM(status = 'RUNNING') AS running,
              SUM(status = 'DONE' AND created_at > UTC_TIMESTAMP() - INTERVAL 1 DAY) AS done_day,
              SUM(status = 'FAILED' AND created_at > UTC_TIMESTAMP() - INTERVAL 1 DAY) AS failed_day
         FROM ai_jobs`
    ),
  ]);
  return {
    configured: providerConfigured(),
    settings: { multiplier: s.aiMultiplier, minTopupUsd: s.aiMinTopupUsd, cutoutModel: s.aiCutoutModel, trainerModel: s.aiTrainerModel, upscaleModel: s.aiUpscaleModel, writerModel: s.aiWriterModel, writerMaxUsd: s.aiWriterMaxUsd },
    ...models,
    totals,
    vault: v,
    sync: syncStatus(),
    jobs: { queued: Number(jobs.queued || 0), running: Number(jobs.running || 0), doneDay: Number(jobs.done_day || 0), failedDay: Number(jobs.failed_day || 0) },
  };
}

export async function saveAiSettings(b) {
  const clean = {};
  if (b.multiplier !== undefined && b.multiplier !== '') {
    const n = Number(b.multiplier);
    if (!Number.isFinite(n) || n < 1 || n > 100) throw new AiError('Multiplier: 1 to 100');
    clean.ai_multiplier = Math.round(n * 100) / 100;
  }
  if (b.minTopupUsd !== undefined && b.minTopupUsd !== '') {
    const n = Number(b.minTopupUsd);
    if (!Number.isFinite(n) || n < 1 || n > 100000) throw new AiError('Smallest top-up: $1 to $100,000');
    clean.ai_min_topup_usd = Math.round(n * 100) / 100;
  }
  if (b.writerModel !== undefined) {
    const id = String(b.writerModel ?? '').trim();
    if (!/^[a-z0-9._-]+\/[a-z0-9._:-]+$/i.test(id)) throw new AiError('Writer model: a model id like google/gemini-2.5-flash');
    clean.ai_writer_model = id;
  }
  if (b.writerMaxUsd !== undefined && b.writerMaxUsd !== '') {
    const n = Number(b.writerMaxUsd);
    if (!Number.isFinite(n) || n < 0.005 || n > 2) throw new AiError('Most one writer use can cost: $0.005 to $2');
    clean.ai_writer_max_usd = Math.round(n * 1000) / 1000;
  }
  for (const [key, col] of [
    ['cutoutModel', 'ai_cutout_model'],
    ['upscaleModel', 'ai_upscale_model'],
    ['trainerModel', 'ai_trainer_model'],
  ]) {
    if (b[key] === undefined) continue;
    const id = String(b[key] ?? '').trim();
    if (id) {
      const m = await getModel(id, { enabledOnly: false });
      if (!m) throw new AiError(`${id} isn't in the model list. Sync first.`);
      if (!m.priceable) throw new AiError(`${m.name} can't be priced before a run, so it can't be used`);
      if (key === 'upscaleModel' && !m.fields.some((f) => f.type === 'image')) throw new AiError(`${m.name} doesn't take an image`);
      if (key === 'cutoutModel' && !m.fields.some((f) => f.type === 'image')) throw new AiError(`${m.name} doesn't take an image`);
      if (key === 'trainerModel' && m.category !== 'training') throw new AiError(`${m.name} isn't a style trainer`);
    }
    clean[col] = id;
  }
  for (const [k, v] of Object.entries(clean)) await query('INSERT INTO settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [k, String(v)]);
  clearSettingsCache();
  return clean;
}
