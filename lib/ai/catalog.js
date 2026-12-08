import { query } from '../db';
import { listModels, prices } from './fal';
import { parseModelSchema } from './schema.mjs';
import { billingKind } from './pricing';

/*
 * The model catalog: every image model the provider lists (text-to-image, image-to-image) plus the
 * trainers for creator styles, with their input fields and prices. Admins switch models on and off;
 * new models arrive switched off. Video, audio and 3D models are never synced.
 */

export const IMAGE_CATEGORIES = ['text-to-image', 'image-to-image'];
export const TRAINING_CATEGORY = 'training';
// With each model's settings included the provider returns at most 10 models a page.
const PAGE_SIZE = 10;
const MAX_PAGES = 200;

const j = (v, fallback) => {
  if (v == null) return fallback;
  if (typeof v === 'object') return v;
  try {
    return JSON.parse(v);
  } catch {
    return fallback;
  }
};

function modelRow(r) {
  return {
    id: r.endpoint_id,
    name: r.name || r.endpoint_id,
    category: r.category,
    description: r.description,
    thumbnail: r.thumbnail,
    unit: r.unit,
    unitPrice: r.unit_price == null ? null : Number(r.unit_price),
    priceable: Boolean(r.priceable),
    fields: j(r.inputs, []),
    required: j(r.required_inputs, []),
    outputs: j(r.outputs, []),
    takesImages: Boolean(r.takes_images),
    transparent: Boolean(r.transparent),
    takesLoras: Boolean(r.takes_loras),
    paired: j(r.paired_ids, []),
    enabled: Boolean(r.enabled),
    sort: Number(r.sort),
    status: r.status,
    syncedAt: r.synced_at,
  };
}

// The sync takes a few minutes (hundreds of models, 10 a page), so it runs in the background and the
// admin page follows its progress. Shared across the process (routes load separate module copies).
const syncState = () => (globalThis.__cbAiSync ??= { running: false, found: 0, stage: '', startedAt: null, result: null });

export function syncStatus() {
  const s = syncState();
  return { running: s.running, found: s.found, stage: s.stage, startedAt: s.startedAt, result: s.result };
}

/** Starts a sync unless one is running. */
export function startSync() {
  const s = syncState();
  if (s.running) return syncStatus();
  Object.assign(s, { running: true, found: 0, stage: 'models', startedAt: new Date().toISOString(), result: null });
  syncCatalog()
    .then((r) => {
      s.result = { ...r, at: new Date().toISOString() };
    })
    .catch((e) => {
      s.result = { synced: 0, priced: 0, errors: [e?.message ?? 'Sync failed'], at: new Date().toISOString() };
    })
    .finally(() => {
      s.running = false;
      s.stage = '';
    });
  return syncStatus();
}

/** Pulls the provider's catalog and prices into ai_models. Admin-only (slow: many pages). */
export async function syncCatalog() {
  const seen = [];
  const errors = [];
  for (const category of [...IMAGE_CATEGORIES, TRAINING_CATEGORY]) {
    let cursor = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      let d;
      try {
        d = await listModels({ category, cursor, limit: PAGE_SIZE });
      } catch (e) {
        errors.push(`${category}: ${e.message}`);
        break;
      }
      for (const m of d?.models ?? []) {
        const meta = m.metadata ?? {};
        const id = String(m.endpoint_id || '');
        if (!id || /video|audio|speech|3d|music/i.test(`${meta.category ?? ''}`)) continue;
        if (meta.kind && meta.kind !== 'inference' && meta.kind !== 'training') continue;
        const isTrainer = category === TRAINING_CATEGORY || meta.kind === 'training';
        // Only image trainers that make a style (LoRA) usable by an image model.
        if (isTrainer && !/lora|style|train/i.test(id)) continue;
        let parsed = { fields: [], required: [], outputs: [], flags: {} };
        try {
          parsed = parseModelSchema(m.openapi, id);
        } catch {
          // keep it, without fields (it can't be used until the next sync parses)
        }
        if (!isTrainer && !parsed.fields.some((f) => f.key === 'prompt') && !parsed.flags.takesImages) continue;
        const paired = isTrainer ? meta.inference_endpoint_ids ?? [] : meta.training_endpoint_ids ?? [];
        await query(
          `INSERT INTO ai_models (endpoint_id, name, category, description, thumbnail, inputs, required_inputs, outputs, takes_images, transparent, takes_loras, paired_ids, status, synced_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())
           ON DUPLICATE KEY UPDATE name = VALUES(name), category = VALUES(category), description = VALUES(description), thumbnail = VALUES(thumbnail),
             inputs = VALUES(inputs), required_inputs = VALUES(required_inputs), outputs = VALUES(outputs), takes_images = VALUES(takes_images),
             transparent = VALUES(transparent), takes_loras = VALUES(takes_loras), paired_ids = VALUES(paired_ids), status = VALUES(status), synced_at = VALUES(synced_at)`,
          [
            id.slice(0, 160),
            String(meta.display_name || id).slice(0, 160),
            isTrainer ? TRAINING_CATEGORY : String(meta.category || category).slice(0, 40),
            String(meta.description || '').slice(0, 600),
            meta.thumbnail_url ? String(meta.thumbnail_url).slice(0, 500) : null,
            JSON.stringify(parsed.fields),
            JSON.stringify(parsed.required),
            JSON.stringify(parsed.outputs),
            parsed.flags.takesImages ? 1 : 0,
            parsed.flags.transparent ? 1 : 0,
            parsed.flags.takesLoras ? 1 : 0,
            JSON.stringify(Array.isArray(paired) ? paired.slice(0, 10) : []),
            String(meta.status || 'active').slice(0, 20),
          ]
        );
        seen.push(id);
        syncState().found = seen.length;
      }
      if (!d?.has_more || !d?.next_cursor) break;
      cursor = d.next_cursor;
    }
  }
  // Prices (also for models seen earlier).
  syncState().stage = 'prices';
  const all = (await query('SELECT endpoint_id FROM ai_models')).map((r) => r.endpoint_id);
  let priced = 0;
  try {
    const p = await prices(all);
    for (const id of all) {
      const x = p.get(id);
      const kind = x ? billingKind(x.unit) : null;
      const ok = Boolean(x && kind && Number.isFinite(x.unitPrice) && x.unitPrice > 0);
      if (ok) priced++;
      await query('UPDATE ai_models SET unit = ?, unit_price = ?, priceable = ? WHERE endpoint_id = ?', [
        x ? String(x.unit).slice(0, 40) : null,
        x && Number.isFinite(x.unitPrice) ? x.unitPrice : null,
        ok ? 1 : 0,
        id,
      ]);
    }
  } catch (e) {
    errors.push(`prices: ${e.message}`);
  }
  // Models the provider no longer lists: switch off (kept for history).
  if (seen.length && !errors.length) {
    const marks = seen.map(() => '?').join(',');
    await query(`UPDATE ai_models SET status = 'gone', enabled = 0 WHERE endpoint_id NOT IN (${marks})`, seen);
  }
  return { synced: seen.length, priced, errors };
}

/** Enabled image models, for the studio (only ones we can price up front). */
export async function enabledModels() {
  const rows = await query(
    `SELECT * FROM ai_models WHERE enabled = 1 AND priceable = 1 AND status <> 'gone' AND category <> ? ORDER BY sort DESC, category = 'text-to-image' DESC, name`,
    [TRAINING_CATEGORY]
  );
  return rows.map(modelRow);
}

export async function enabledTrainers() {
  const rows = await query(`SELECT * FROM ai_models WHERE enabled = 1 AND priceable = 1 AND status <> 'gone' AND category = ? ORDER BY sort DESC, name`, [
    TRAINING_CATEGORY,
  ]);
  return rows.map(modelRow);
}

export async function getModel(id, { enabledOnly = true } = {}) {
  const [r] = await query('SELECT * FROM ai_models WHERE endpoint_id = ?', [String(id ?? '').slice(0, 160)]);
  if (!r) return null;
  const m = modelRow(r);
  if (enabledOnly && (!m.enabled || !m.priceable || m.status === 'gone')) return null;
  return m;
}

// ── admin ──

const SORTS = {
  on: 'enabled DESC, sort DESC, name',
  name: 'name, endpoint_id',
  cheap: 'unit_price IS NULL, unit_price, name',
  dear: 'unit_price IS NULL, unit_price DESC, name',
  unit: 'unit IS NULL, unit, unit_price, name',
  type: 'category, name',
  maker: "SUBSTRING_INDEX(endpoint_id, '/', 2), name",
};

/** WHERE for the admin list (and the bulk switches, which act on exactly what the list shows). */
function adminWhere({ q = '', category = '', state = '', unit = '', feature = '' } = {}) {
  const where = ["status <> 'gone'"];
  const args = [];
  if (q) {
    where.push('(endpoint_id LIKE ? OR name LIKE ? OR description LIKE ?)');
    args.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (category) {
    where.push('category = ?');
    args.push(category);
  }
  if (state === 'on') where.push('enabled = 1');
  if (state === 'off') where.push('enabled = 0');
  if (state === 'priced') where.push('priceable = 1');
  if (state === 'priced-off') where.push('priceable = 1 AND enabled = 0');
  if (state === 'unpriced') where.push('priceable = 0');
  if (unit) {
    where.push('unit = ?');
    args.push(unit);
  }
  if (feature === 'images') where.push('takes_images = 1');
  if (feature === 'text') where.push('takes_images = 0');
  if (feature === 'transparent') where.push('transparent = 1');
  if (feature === 'styles') where.push('takes_loras = 1');
  return { sql: where.join(' AND '), args };
}

export async function adminModels(filters = {}) {
  const w = adminWhere(filters);
  const order = SORTS[filters.sort] ?? SORTS.on;
  const rows = await query(`SELECT * FROM ai_models WHERE ${w.sql} ORDER BY ${order} LIMIT 1000`, w.args);
  const [counts] = await query("SELECT COUNT(*) AS total, SUM(enabled) AS enabled, SUM(priceable) AS priceable, MAX(synced_at) AS synced FROM ai_models WHERE status <> 'gone'");
  const units = await query("SELECT unit, COUNT(*) AS n, SUM(priceable) AS priced FROM ai_models WHERE status <> 'gone' AND unit IS NOT NULL AND unit <> '' GROUP BY unit ORDER BY n DESC");
  return {
    models: rows.map((r) => {
      const m = modelRow(r);
      delete m.fields;
      return { ...m, fieldCount: j(r.inputs, []).length };
    }),
    shown: { total: rows.length, on: rows.filter((r) => Number(r.enabled)).length, priced: rows.filter((r) => Number(r.priceable)).length },
    units: units.map((u) => ({ unit: u.unit, count: Number(u.n), priced: Number(u.priced || 0) })),
    counts: { total: Number(counts.total || 0), enabled: Number(counts.enabled || 0), priceable: Number(counts.priceable || 0), synced: counts.synced },
  };
}

export async function setModelEnabled(id, enabled) {
  const [m] = await query('SELECT priceable, status FROM ai_models WHERE endpoint_id = ?', [String(id ?? '').slice(0, 160)]);
  if (!m) throw new Error('Model not found');
  if (enabled && (!Number(m.priceable) || m.status === 'gone')) return { ok: false, reason: "This model's price can't be worked out before a run, so it can't be switched on." };
  await query('UPDATE ai_models SET enabled = ? WHERE endpoint_id = ?', [enabled ? 1 : 0, id]);
  return { ok: true };
}

/** Switches on (only models that can be priced) or off every model the admin list shows with these filters. */
export async function setAllEnabled(enabled, filters = {}) {
  const w = adminWhere(filters);
  const r = await query(`UPDATE ai_models SET enabled = ? WHERE ${w.sql}${enabled ? ' AND priceable = 1' : ''}`, [enabled ? 1 : 0, ...w.args]);
  return { changed: r.affectedRows };
}

export async function setModelSort(id, sort) {
  await query('UPDATE ai_models SET sort = ? WHERE endpoint_id = ?', [Math.max(-1000, Math.min(1000, Math.round(Number(sort) || 0))), id]);
}
