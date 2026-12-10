import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, stat } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import yazl from 'yazl';
import { query } from '../db';
import { getSettings } from '../settings';
import { uploadDir } from '../uploads';
import { CollectionError, getOwnedCollection, PRE_PAY } from '../collections';
import { AiError } from './errors';
import { getModel } from './catalog';
import { account } from './credits';
import { UPSCALE_KEYS, chargeFor, outputPixels, providerCost } from './pricing';
import { KEEP_DAYS, cleanInput, createJob, onJobFinished, quoteRun } from './jobs';
import { absPath, fileUrl, randomName, removeTree, saveFile, userDir } from './files';
import { styleForRun } from './styles';
import { META_BATCH, cleanSymbol, describe, fitName, projectContext, traitSchema, writerMax } from './writer';

/*
 * Collections made with the generator. Three ways to make one:
 *   traits      AI-made trait layers (backgrounds, bodies, hats, ...) that we stack into every NFT, with
 *               exact attributes and rarity weights. Overlay layers need a transparent background:
 *               from the model itself, a background-removal model (admin setting), or a plain green
 *               background we key out.
 *   variations  A prompt template with {slots}; each NFT is one run with its own options. Any NFT can be
 *               re-rolled.
 *   freeform    Pick images you made (or upload) and type their attributes.
 *   remix       From your own images: every NFT is an edit of one of them (same character and style, new
 *               traits from a prompt template with {slots}); your originals can be NFTs too.
 * Trait layers can also use art you drew yourself (uploaded per option) instead of AI runs.
 * The AI writer (writer.js) can fill in names, descriptions, symbols, layers, templates and prompts, and
 * look at the finished NFTs to write each one's name, description and traits.
 * Then the collection art (cover, banner, hidden placeholder), a zip in the same format as a normal
 * upload, and "Launch this collection" (attaches the zip to a new collection).
 * Every AI run is charged when it's queued; stacking, collages and zips are free.
 */

const MODES = ['traits', 'variations', 'freeform', 'remix'];
const isVar = (mode) => mode === 'variations' || mode === 'remix';
const MAX_REFS = 20;
const MAX_LAYERS = 12;
const MAX_OPTIONS = 60;
const MAX_SLOTS = 10;
const MAX_SIZE = 50_000;
const NAME_BYTES = 32;
const GREEN_NOTE = ', isolated on a plain solid pure green (#00FF00) background, no shadow, nothing else';

const j = (v, d) => {
  if (v == null) return d;
  if (typeof v === 'object') return v;
  try {
    return JSON.parse(v);
  } catch {
    return d;
  }
};
const str = (v, max) => String(v ?? '').trim().slice(0, max);
const id8 = () => randomUUID().slice(0, 8);
const pdir = (p) => `${userDir(p.user_id)}/p/${p.id}`;
// Working on a collection keeps it (and the runs it uses) for another 30 days.
async function touch(id) {
  await query(`UPDATE ai_projects SET expires_at = UTC_TIMESTAMP() + INTERVAL ${KEEP_DAYS} DAY WHERE id = ?`, [id]);
  await query(`UPDATE ai_jobs SET expires_at = UTC_TIMESTAMP() + INTERVAL ${KEEP_DAYS} DAY WHERE project_id = ?`, [id]);
}

/** "Name #N" that fits the 32-byte on-chain limit. */
export function itemName(base, n) {
  const suffix = ` #${n}`;
  let b = String(base || 'Untitled').trim();
  while (Buffer.byteLength(b + suffix, 'utf8') > NAME_BYTES && b.length) b = b.slice(0, -1);
  return `${b.trim()}${suffix}`;
}

// ── config ──

function cleanWeight(w) {
  const n = Number(w);
  return Number.isFinite(n) && n > 0 ? Math.min(10_000, Math.round(n * 100) / 100) : 1;
}

function cleanBox(b) {
  const c = (v, d) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : d;
  };
  const box = { x: c(b?.x, 0), y: c(b?.y, 0), w: c(b?.w, 1), h: c(b?.h, 1) };
  box.w = Math.max(0.02, Math.min(box.w, 1 - box.x));
  box.h = Math.max(0.02, Math.min(box.h, 1 - box.y));
  return box;
}

const MAX_RULES = 50;

/**
 * Trait rules: "if <trait> is <option>, never / always <other trait> <option>". Traits and options are
 * referred to by layer and option ids (trait layers) or by slot key and option text (templates).
 * Rules that point at something no longer there are dropped.
 */
function cleanRules(raw, old, known) {
  const seen = new Set();
  const out = [];
  for (const r of (Array.isArray(raw) ? raw : old ?? []).slice(0, MAX_RULES)) {
    const rule = {
      if: { t: str(r?.if?.t, 40), v: str(r?.if?.v, 200) },
      then: r?.then === 'always' ? 'always' : 'never',
      with: { t: str(r?.with?.t, 40), v: str(r?.with?.v, 200) },
    };
    if (rule.if.t === rule.with.t || !known.get(rule.if.t)?.has(rule.if.v) || !known.get(rule.with.t)?.has(rule.with.v)) continue;
    const k = JSON.stringify(rule);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(rule);
  }
  return out;
}

/** Whether a picked combination keeps every rule. `layers[i].rk` / `option.rk`: the keys rules use. */
function keepsRules(layers, combo, rules) {
  for (const r of rules) {
    const a = layers.findIndex((l) => l.rk === r.if.t);
    const b = layers.findIndex((l) => l.rk === r.with.t);
    if (a < 0 || b < 0 || combo[a].rk !== r.if.v) continue;
    if (r.then === 'never' ? combo[b].rk === r.with.v : combo[b].rk !== r.with.v) return false;
  }
  return true;
}

function cleanConfig(mode, raw, old = {}) {
  const c = raw && typeof raw === 'object' ? raw : {};
  const base = {
    model: str(c.model ?? old.model, 160),
    params: c.params && typeof c.params === 'object' ? c.params : old.params ?? {},
    style: c.style === null ? null : str(c.style ?? old.style ?? '', 36) || null,
    symbol: cleanSymbol(c.symbol ?? old.symbol),
  };
  if (mode === 'traits') {
    const layers = (Array.isArray(c.layers) ? c.layers : old.layers ?? []).slice(0, MAX_LAYERS).map((l) => ({
      id: str(l?.id, 12) || id8(),
      name: str(l?.name, 40) || 'Layer',
      kind: l?.kind === 'background' ? 'background' : 'overlay',
      box: cleanBox(l?.box),
      options: (Array.isArray(l?.options) ? l.options : []).slice(0, MAX_OPTIONS).map((o) => ({
        id: str(o?.id, 12) || id8(),
        name: str(o?.name, 40) || 'Option',
        prompt: str(o?.prompt, 1000),
        weight: cleanWeight(o?.weight),
        upload: str(o?.upload, 200) || null, // your own art for this trait instead of an AI run
      })),
    }));
    const names = new Set();
    for (const l of layers) {
      if (names.has(l.name.toLowerCase())) throw new AiError(`Two layers are named "${l.name}"`);
      names.add(l.name.toLowerCase());
    }
    const rules = cleanRules(c.rules, old.rules, new Map(layers.map((l) => [l.id, new Set(l.options.map((o) => o.id))])));
    return { ...base, stylePrompt: str(c.stylePrompt ?? old.stylePrompt, 600), canvas: [512, 768, 1024, 1536, 2048].includes(Number(c.canvas)) ? Number(c.canvas) : old.canvas ?? 1024, layers, rules };
  }
  if (isVar(mode)) {
    const template = str(c.template ?? old.template, 1500);
    const slots = (Array.isArray(c.slots) ? c.slots : old.slots ?? []).slice(0, MAX_SLOTS).map((s) => ({
      key: str(s?.key, 24).replace(/[^a-z0-9_]/gi, '_').toLowerCase() || 'slot',
      trait: str(s?.trait, 40) || 'Trait',
      options: (Array.isArray(s?.options) ? s.options : []).slice(0, MAX_OPTIONS).map((o) => ({ value: str(o?.value, 200), weight: cleanWeight(o?.weight) })).filter((o) => o.value),
    }));
    const rules = cleanRules(c.rules, old.rules, new Map(slots.map((sl) => [sl.key, new Set(sl.options.map((o) => o.value))])));
    if (mode !== 'remix') return { ...base, template, slots, rules };
    const refs = [...new Set((Array.isArray(c.refs) ? c.refs : old.refs ?? []).map((f) => str(f, 200)).filter(Boolean))].slice(0, MAX_REFS);
    return {
      ...base,
      template,
      slots,
      rules,
      refs,
      refStrategy: ['even', 'random'].includes(c.refStrategy) ? c.refStrategy : old.refStrategy ?? 'even',
      includeOriginals: c.includeOriginals !== undefined ? Boolean(c.includeOriginals) : Boolean(old.includeOriginals),
      look: str(c.look ?? old.look, 300),
    };
  }
  return base;
}

/** A picked or uploaded image, copied into the collection's folder (uploads expire after 30 days). */
async function adoptFile(user, p, rel, sub) {
  const r = String(rel ?? '');
  if (r.startsWith(`${pdir(p)}/`) && !r.includes('..')) return r;
  if (!r.startsWith(`${userDir(user.id)}/`) || r.includes('..')) throw new AiError("One of the images isn't yours or has expired");
  const ext = (r.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
  const dest = `${pdir(p)}/${sub}/${randomName()}.${ext}`;
  try {
    await mkdir(path.dirname(absPath(dest)), { recursive: true });
    await copyFile(absPath(r), absPath(dest));
  } catch {
    throw new AiError('One of the images has expired. Add it again.');
  }
  return dest;
}

/** Copies the config's images (your references, your own trait art) into the collection. */
async function adoptFiles(user, p, mode, config) {
  if (mode === 'remix') {
    const refs = [];
    for (const f of config.refs ?? []) {
      const d = await adoptFile(user, p, f, 'refs');
      if (!refs.includes(d)) refs.push(d);
    }
    config.refs = refs;
  }
  if (mode === 'traits') {
    for (const l of config.layers ?? []) for (const o of l.options) if (o.upload) o.upload = await adoptFile(user, p, o.upload, 'traits');
  }
  return config;
}

// ── views ──

async function layerFiles(p) {
  // Per option: the newest run wins. An overlay's picture is its cut-out (or the green keyed out).
  const rows = await query(
    "SELECT id, purpose, ref, status, outputs, result, error FROM ai_jobs WHERE project_id = ? AND purpose IN ('layer', 'cutout') ORDER BY created_at",
    [p.id]
  );
  const out = new Map();
  for (const r of rows) {
    const prev = out.get(r.ref) ?? {};
    const outputs = j(r.outputs, []);
    const res = j(r.result, {});
    const busy = r.status === 'QUEUED' || r.status === 'RUNNING';
    if (r.purpose === 'layer') {
      if (busy) out.set(r.ref, { file: prev.file, pending: true });
      else if (r.status === 'FAILED') out.set(r.ref, { file: prev.file, error: r.error });
      else if (res.cutout) out.set(r.ref, { file: prev.file, pending: true });
      else out.set(r.ref, { file: res.keyed || outputs[0]?.file || prev.file });
    } else if (busy) out.set(r.ref, { file: prev.file, pending: true });
    else if (r.status === 'FAILED') out.set(r.ref, { file: prev.file, error: r.error });
    else out.set(r.ref, { file: outputs[0]?.file || prev.file });
  }
  return out;
}

export async function projectView(p, { items = true } = {}) {
  const config = j(p.config, {});
  const view = {
    id: p.id,
    name: p.name,
    description: p.description,
    mode: p.mode,
    config,
    size: Number(p.size),
    status: p.status,
    progress: Number(p.progress),
    progressTotal: Number(p.progress_total),
    message: p.message,
    cover: p.cover_file ? { file: p.cover_file, url: fileUrl(p.cover_file) } : null,
    banner: p.banner_file ? { file: p.banner_file, url: fileUrl(p.banner_file) } : null,
    hidden: p.hidden_file ? { file: p.hidden_file, url: fileUrl(p.hidden_file) } : null,
    zip: p.zip_file ? { url: fileUrl(p.zip_file, { download: `${p.name.replace(/[^a-z0-9 _-]/gi, '').trim() || 'collection'}.zip` }), bytes: Number(p.zip_bytes ?? 0) } : null,
    launchedCollectionId: p.launched_collection_id,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
    expiresAt: p.expires_at,
  };
  const pend = await query("SELECT purpose, COUNT(*) AS n FROM ai_jobs WHERE project_id = ? AND status IN ('QUEUED', 'RUNNING') GROUP BY purpose", [p.id]);
  view.pending = Object.fromEntries(pend.map((r) => [r.purpose, Number(r.n)]));
  if (p.mode === 'traits') {
    const files = await layerFiles(p);
    for (const l of config.layers ?? []) {
      for (const o of l.options) {
        const f = o.upload ? { file: o.upload } : files.get(`${l.id}/${o.id}`) ?? {};
        o.file = f.file ?? null;
        o.url = f.file ? fileUrl(f.file) : null;
        o.pending = Boolean(f.pending);
        o.error = f.error ?? null;
      }
    }
  }
  if (p.mode === 'remix') view.refs = (config.refs ?? []).map((f) => ({ file: f, url: fileUrl(f) }));
  if (items) {
    // The page shows the first 600; the counts cover all of them.
    const rows = await query('SELECT idx, file, name, description, attributes, prompt, ref_file, upscaled, job_id FROM ai_project_items WHERE project_id = ? ORDER BY idx LIMIT 600', [p.id]);
    const [c] = await query('SELECT COUNT(*) AS n, COALESCE(SUM(file IS NOT NULL), 0) AS made, COALESCE(SUM(file IS NOT NULL AND upscaled = 1), 0) AS up FROM ai_project_items WHERE project_id = ?', [p.id]);
    view.counts = { total: Number(c.n), made: Number(c.made), upscaled: Number(c.up) };
    view.upscaler = await upscalerView();
    const ups = await query("SELECT ref FROM ai_jobs WHERE project_id = ? AND purpose = 'upscale' AND status IN ('QUEUED', 'RUNNING')", [p.id]);
    const upscaling = new Set(ups.map((r) => r.ref));
    const jobs = isVar(p.mode) ? await query("SELECT ref, status, error FROM ai_jobs WHERE project_id = ? AND purpose = 'item' ORDER BY created_at", [p.id]) : [];
    const jstate = new Map(jobs.map((r) => [r.ref, r]));
    view.items = rows.map((r) => {
      const js = jstate.get(String(r.idx));
      return {
        idx: Number(r.idx),
        name: r.name || itemName(p.name, Number(r.idx) + 1),
        customName: r.name || '',
        description: r.description || '',
        file: r.file,
        url: r.file ? fileUrl(r.file) : null,
        attributes: j(r.attributes, []),
        prompt: isVar(p.mode) ? r.prompt : null,
        ref: p.mode === 'remix' && r.ref_file ? fileUrl(r.ref_file) : null,
        original: p.mode === 'remix' && !r.prompt,
        pending: js ? js.status === 'QUEUED' || js.status === 'RUNNING' : false,
        error: js?.status === 'FAILED' ? js.error : null,
        upscaled: Boolean(Number(r.upscaled)),
        upscaling: upscaling.has(String(r.idx)),
      };
    });
  }
  return view;
}

export async function getProject(user, id) {
  const [p] = await query('SELECT * FROM ai_projects WHERE id = ? AND user_id = ?', [String(id ?? '').slice(0, 36), user.id]);
  if (!p) throw new AiError('Collection not found (it may have expired)');
  return p;
}

export async function listProjects(user) {
  const rows = await query(
    `SELECT p.*, (SELECT COUNT(*) FROM ai_project_items i WHERE i.project_id = p.id) AS items,
            (SELECT file FROM ai_project_items i WHERE i.project_id = p.id AND i.file IS NOT NULL ORDER BY idx LIMIT 1) AS first_file
       FROM ai_projects p WHERE p.user_id = ? ORDER BY p.updated_at DESC LIMIT 100`,
    [user.id]
  );
  return rows.map((p) => ({
    id: p.id,
    name: p.name,
    mode: p.mode,
    status: p.status,
    items: Number(p.items),
    thumb: p.cover_file || p.first_file ? fileUrl(p.cover_file || p.first_file) : null,
    ready: Boolean(p.zip_file),
    launchedCollectionId: p.launched_collection_id,
    updatedAt: p.updated_at,
    expiresAt: p.expires_at,
  }));
}

export async function createProject(user, body) {
  const name = str(body?.name, 32);
  if (!name) throw new AiError('Give the collection a name');
  const mode = MODES.includes(body?.mode) ? body.mode : null;
  if (!mode) throw new AiError('Pick how to make it');
  const [{ n }] = await query('SELECT COUNT(*) AS n FROM ai_projects WHERE user_id = ?', [user.id]);
  if (Number(n) >= 50) throw new AiError('You have 50 collections in the generator. Delete one first.');
  const id = randomUUID();
  const config = await adoptFiles(user, { id, user_id: user.id }, mode, cleanConfig(mode, body?.config ?? {}));
  if (mode === 'traits' && !config.layers.length) {
    config.layers = [
      { id: id8(), name: 'Background', kind: 'background', box: { x: 0, y: 0, w: 1, h: 1 }, options: [] },
      { id: id8(), name: 'Character', kind: 'overlay', box: { x: 0.1, y: 0.1, w: 0.8, h: 0.9 }, options: [] },
    ];
  }
  if (mode === 'variations' && !config.template) {
    config.template = 'a cute {creature} wearing {outfit}, {background} background, digital art';
    config.slots = [
      { key: 'creature', trait: 'Creature', options: [] },
      { key: 'outfit', trait: 'Outfit', options: [] },
      { key: 'background', trait: 'Background', options: [] },
    ];
  }
  if (mode === 'remix' && !config.template) {
    config.template = 'the same character, wearing {outfit}, {background} background, same art style';
    config.slots = [
      { key: 'outfit', trait: 'Outfit', options: [] },
      { key: 'background', trait: 'Background', options: [] },
    ];
  }
  await query(`INSERT INTO ai_projects (id, user_id, name, description, mode, config, expires_at) VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP() + INTERVAL ${KEEP_DAYS} DAY)`, [
    id,
    user.id,
    name,
    str(body?.description, 1000),
    mode,
    JSON.stringify(config),
  ]);
  return projectView(await getProject(user, id));
}

/** Saves name, description and the mode's settings. Changing anything clears the built zip. */
export async function updateProject(user, id, body) {
  const p = await getProject(user, id);
  if (p.status === 'RENDERING') throw new AiError('Wait for the current step to finish');
  const name = body?.name !== undefined ? str(body.name, 32) : p.name;
  if (!name) throw new AiError('Give the collection a name');
  const description = body?.description !== undefined ? str(body.description, 1000) : p.description;
  const config = body?.config !== undefined ? await adoptFiles(user, p, p.mode, cleanConfig(p.mode, body.config, j(p.config, {}))) : j(p.config, {});
  await query(`UPDATE ai_projects SET name = ?, description = ?, config = ?, zip_file = NULL, expires_at = UTC_TIMESTAMP() + INTERVAL ${KEEP_DAYS} DAY WHERE id = ?`, [
    name,
    description,
    JSON.stringify(config),
    p.id,
  ]);
  return projectView(await getProject(user, id));
}

export async function deleteProject(user, id) {
  const p = await getProject(user, id);
  if (p.status === 'RENDERING') throw new AiError('Wait for the current step to finish');
  await purge(p);
  return { ok: true };
}

async function purge(p) {
  await removeTree(pdir(p));
  await query('DELETE FROM ai_project_items WHERE project_id = ?', [p.id]);
  await query('DELETE FROM ai_projects WHERE id = ?', [p.id]);
}

// ── runs ──

async function runModel(user, config) {
  const model = await getModel(config.model);
  if (!model) throw new AiError('Pick a model first (the one chosen is switched off)');
  return model;
}

/** The input for one run of this project's model. */
function runInput(user, model, config, prompt, extraParams = {}) {
  const params = { ...(config.params ?? {}), ...extraParams, prompt };
  if (model.fields.some((f) => f.key === 'num_images')) params.num_images = 1;
  return cleanInput(user, model, params);
}

/** Sets the model's own transparent-background option when it has one. */
function transparentParams(model) {
  const bg = model.fields.find((f) => f.key === 'background');
  if (bg?.options?.includes('transparent')) return { background: 'transparent' };
  if (model.fields.some((f) => f.key === 'transparent_background')) return { transparent_background: true };
  return null;
}

async function cutoutModel() {
  const s = await getSettings();
  if (!s.aiCutoutModel) return null;
  const m = await getModel(s.aiCutoutModel, { enabledOnly: false });
  if (!m || !m.priceable || m.status === 'gone') return null;
  const field = m.fields.find((f) => f.type === 'image');
  return field ? { model: m, field: field.key } : null;
}

const pl0 = (model) => model.fields.find((f) => f.key === 'image_size');

/** What the next generate step would make and cost. */
/** The input key that takes the reference image, for a model that edits images. */
function refParams(model, file) {
  const one = model.fields.find((f) => f.type === 'image' && /(^|_)image_url$|^image$/.test(f.key));
  if (one) return { [one.key]: file };
  const many = model.fields.find((f) => f.type === 'images');
  if (many) return { [many.key]: [file] };
  const any = model.fields.find((f) => f.type === 'image' && !/mask/.test(f.key));
  if (any) return { [any.key]: file };
  throw new AiError('This model can\'t take your images. Pick one marked “Edits images”.');
}

async function plan(user, p, body) {
  const config = j(p.config, {});
  const model = await runModel(user, config);
  const style = await styleForRun(user, config.style, model);
  const runs = [];
  if (p.mode === 'traits') {
    const files = await layerFiles(p);
    const only = body?.only ? String(body.only) : null; // "layer/option" to redo one
    const tp = transparentParams(model);
    const cut = tp ? null : await cutoutModel();
    for (const l of config.layers ?? []) {
      for (const o of l.options) {
        const ref = `${l.id}/${o.id}`;
        if (o.upload) {
          if (only === ref) throw new AiError(`"${o.name}" uses your own image`);
          continue;
        }
        if (only ? ref !== only : files.get(ref)?.file || files.get(ref)?.pending) continue;
        if (files.get(ref)?.pending) throw new AiError(`"${o.name}" is already being made`);
        if (!o.prompt) throw new AiError(`Write a prompt for "${o.name}" in ${l.name}, or upload its image`);
        const overlay = l.kind === 'overlay';
        let prompt = [o.prompt, config.stylePrompt].filter(Boolean).join(', ');
        if (overlay && !tp && !cut) prompt += GREEN_NOTE;
        runs.push({ ref, purpose: 'layer', prompt, extra: overlay && tp ? tp : {}, cutout: overlay && !tp && cut ? cut : null });
      }
    }
  } else if (isVar(p.mode)) {
    if (p.mode === 'remix' && !model.takesImages) throw new AiError('Pick a model marked “Edits images”: it needs to take your images');
    const only = body?.only != null ? Number(body.only) : null;
    const rows = await query('SELECT idx, prompt, file, ref_file FROM ai_project_items WHERE project_id = ? ORDER BY idx', [p.id]);
    const busy = new Set(
      (await query("SELECT ref FROM ai_jobs WHERE project_id = ? AND purpose = 'item' AND status IN ('QUEUED', 'RUNNING')", [p.id])).map((r) => r.ref)
    );
    for (const r of rows) {
      if (only != null ? Number(r.idx) !== only : r.file || busy.has(String(r.idx))) continue;
      if (!r.prompt) {
        // One of your originals: nothing to make.
        if (only != null) throw new AiError('That one is your own image');
        continue;
      }
      if (busy.has(String(r.idx))) throw new AiError('That one is already being made');
      if (p.mode === 'remix' && !r.ref_file) throw new AiError('Make the list again: some NFTs have no image to start from');
      runs.push({ ref: String(r.idx), purpose: 'item', prompt: r.prompt, extra: p.mode === 'remix' ? refParams(model, r.ref_file) : {} });
    }
  } else throw new AiError('Freeform collections use images you pick');
  if (!runs.length) throw new AiError('Nothing to make: everything is done or on its way');
  // Runs with the same settings cost the same; runs that send one of your images are priced per image
  // (some models bill the images they take in). Cut-outs are priced on the layer's size.
  const charges = new Map();
  let total = 0;
  for (const r of runs) {
    const k = JSON.stringify(r.extra);
    if (!charges.has(k)) charges.set(k, (await quoteRun(model, runInput(user, model, config, r.prompt, r.extra))).charge);
    total += charges.get(k);
  }
  let cutCharge = 0;
  const cutRuns = runs.filter((r) => r.cutout).length;
  if (cutRuns) {
    // A cut-out takes the layer image in and gives one of the same size back.
    const sample = runInput(user, model, config, runs[0].prompt, runs[0].extra);
    const px = outputPixels(sample, pl0(model));
    const s = await getSettings();
    cutCharge = chargeFor(providerCost(runs.find((r) => r.cutout).cutout.model, {}, { inputPixels: px }), s.aiMultiplier);
  }
  return { model, style, runs, total: total + cutCharge * cutRuns, perRun: charges.values().next().value, cutRuns, cutCharge };
}

export async function estimate(user, id, body) {
  const p = await getProject(user, id);
  const pl = await plan(user, p, body);
  const acct = await account(user.id);
  return { runs: pl.runs.length, perRun: pl.perRun, cutouts: pl.cutRuns, total: pl.total, balance: acct.balance, enough: acct.balance >= pl.total };
}

/** Queues (and charges) the runs from `plan`. */
export async function generate(user, id, body) {
  const p = await getProject(user, id);
  if (p.status === 'RENDERING') throw new AiError('Wait for the current step to finish');
  const pl = await plan(user, p, body);
  const acct = await account(user.id);
  if (acct.balance < pl.total) throw new AiError('Not enough AI credits for this step. Add credits to continue.');
  const config = j(p.config, {});
  let queued = 0;
  for (const r of pl.runs) {
    const input = runInput(user, pl.model, config, r.prompt, r.extra);
    await createJob(user, pl.model, input, { projectId: p.id, purpose: r.purpose, ref: r.ref, prompt: r.prompt, style: pl.style });
    queued++;
    if (r.purpose === 'item') await query('UPDATE ai_project_items SET file = NULL, upscaled = 0 WHERE project_id = ? AND idx = ?', [p.id, Number(r.ref)]);
  }
  await query("UPDATE ai_projects SET zip_file = NULL, status = 'GENERATING' WHERE id = ?", [p.id]);
  await touch(p.id);
  return { queued, project: await projectView(await getProject(user, id)) };
}

// ── traits: cut-outs and stacking ──

/** Makes a plain green background transparent (with soft edges and the green spill removed). */
async function keyGreen(buf) {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const spill = g - Math.max(r, b);
    if (spill > 90 && g > 120) data[i + 3] = 0;
    else if (spill > 40) {
      data[i + 3] = Math.round(data[i + 3] * (1 - (spill - 40) / 50));
      data[i + 1] = Math.max(r, b);
    } else if (spill > 0) data[i + 1] = Math.max(r, b) + Math.round(spill / 2);
  }
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).trim({ threshold: 1 }).png().toBuffer();
}

onJobFinished('layer', async (job, ok) => {
  if (!ok || !job.project_id) return;
  const [p] = await query('SELECT * FROM ai_projects WHERE id = ?', [job.project_id]);
  if (!p) return;
  const config = j(p.config, {});
  const [layerId] = String(job.ref).split('/');
  const layer = (config.layers ?? []).find((l) => l.id === layerId);
  const file = j(job.outputs, [])[0]?.file;
  if (!layer || !file || layer.kind !== 'overlay') return;
  const input = j(job.input, {});
  if (input.background === 'transparent' || input.transparent_background) return;
  const cut = await cutoutModel();
  const user = { id: Number(job.user_id) };
  if (cut && !String(job.prompt).includes('#00FF00')) {
    try {
      const cinput = cleanInput(user, cut.model, { [cut.field]: file });
      await createJob(user, cut.model, cinput, { projectId: p.id, purpose: 'cutout', ref: job.ref, prompt: '' });
      await query('UPDATE ai_jobs SET result = ? WHERE id = ?', [JSON.stringify({ cutout: true }), job.id]);
      return;
    } catch (e) {
      // e.g. not enough credits left for the cut-out: key out the background ourselves instead
      console.error('[ai] cutout', e?.message ?? e);
    }
  }
  const keyed = await keyGreen(await readFile(absPath(file)));
  const rel = file.replace(/\.[a-z0-9]+$/i, '-cut.png');
  await saveFile(rel, keyed);
  await query('UPDATE ai_jobs SET result = ? WHERE id = ?', [JSON.stringify({ keyed: rel }), job.id]);
});

onJobFinished('cutout', async () => undefined);

/**
 * Picks `size` different trait combinations by weight, keeping the trait rules.
 * `fewer`: return as many as there are instead of failing (template lists allow repeats).
 */
export function pickCombos(layers, size, rules = [], { fewer = false } = {}) {
  const total = layers.reduce((n, l) => n * l.options.length, 1);
  if (size > total && !fewer) throw new AiError(`These layers make ${total.toLocaleString('en-US')} different NFTs at most. Add options or pick a smaller size.`);
  const want = Math.min(size, total);
  const pick = (opts) => {
    const sum = opts.reduce((s, o) => s + o.weight, 0);
    let r = Math.random() * sum;
    for (const o of opts) if ((r -= o.weight) <= 0) return o;
    return opts[opts.length - 1];
  };
  const seen = new Set();
  const out = [];
  let tries = 0;
  while (out.length < want) {
    const combo = layers.map((l) => pick(l.options));
    const key = combo.map((o) => o.id).join('|');
    if (!seen.has(key) && keepsRules(layers, combo, rules)) {
      seen.add(key);
      out.push(combo);
      tries = 0;
    } else if (++tries > 5000) {
      // Weights or rules so tight that random picks keep missing: fill in with the unused combinations left.
      const all = [];
      const walk = (i, acc) => {
        if (all.length > 200_000) return;
        if (i === layers.length) {
          const k = acc.map((o) => o.id).join('|');
          if (!seen.has(k) && keepsRules(layers, acc, rules)) all.push(acc);
          return;
        }
        for (const o of layers[i].options) walk(i + 1, [...acc, o]);
      };
      walk(0, []);
      for (const c of all.sort(() => Math.random() - 0.5)) {
        if (out.length >= want) break;
        seen.add(c.map((o) => o.id).join('|'));
        out.push(c);
      }
      break;
    }
  }
  if (out.length < size && !fewer) {
    throw new AiError(
      rules.length
        ? `With your trait rules these layers make ${out.length.toLocaleString('en-US')} different NFTs at most. Loosen a rule, add options or pick a smaller size.`
        : `These layers make ${out.length.toLocaleString('en-US')} different NFTs at most. Add options or pick a smaller size.`
    );
  }
  return out;
}

/** traits: picks the combinations and stacks every NFT (in the background). */
export async function render(user, id, body) {
  const p = await getProject(user, id);
  if (p.mode !== 'traits') throw new AiError('Only trait-layer collections are stacked');
  if (p.status === 'RENDERING') throw new AiError('Already working on it');
  await notBusy(p);
  const size = Math.round(Number(body?.size));
  if (!(size >= 1 && size <= MAX_SIZE)) throw new AiError(`Size: 1 to ${MAX_SIZE.toLocaleString('en-US')}`);
  const view = await projectView(p, { items: false });
  const layers = view.config.layers ?? [];
  if (!layers.length) throw new AiError('Add at least one layer');
  for (const l of layers) {
    if (!l.options.length) throw new AiError(`${l.name} has no options`);
    const missing = l.options.find((o) => !o.file);
    if (missing) throw new AiError(`${l.name} → ${missing.name} ${missing.pending ? 'is still being made' : 'has no image yet'}`);
  }
  const keyed = layers.map((l) => ({ ...l, rk: l.id, options: l.options.map((o) => ({ ...o, rk: o.id })) }));
  const combos = pickCombos(keyed, size, view.config.rules ?? []);
  await query('DELETE FROM ai_project_items WHERE project_id = ?', [p.id]);
  await removeTree(`${pdir(p)}/items`);
  for (let i = 0; i < combos.length; i += 500) {
    const chunk = combos.slice(i, i + 500);
    await query(
      `INSERT INTO ai_project_items (project_id, idx, attributes, prompt) VALUES ${chunk.map(() => '(?, ?, ?, ?)').join(',')}`,
      chunk.flatMap((c, k) => [p.id, i + k, JSON.stringify(c.map((o, li) => ({ trait_type: layers[li].name, value: o.name }))), JSON.stringify(c.map((o) => o.id))])
    );
  }
  await query("UPDATE ai_projects SET size = ?, status = 'RENDERING', progress = 0, progress_total = ?, message = 'Stacking layers', zip_file = NULL WHERE id = ?", [size, size, p.id]);
  runBackground(p.id);
  return projectView(await getProject(user, id));
}

async function stackAll(p) {
  const view = await projectView(p, { items: false });
  const layers = view.config.layers ?? [];
  const canvas = view.config.canvas || 1024;
  const byId = new Map();
  for (const l of layers) for (const o of l.options) byId.set(o.id, { layer: l, file: o.file });
  // Each trait image is resized once.
  const cache = new Map();
  const part = async (layer, file) => {
    const k = `${layer.id}:${file}`;
    if (cache.has(k)) return cache.get(k);
    const src = await readFile(absPath(file));
    let out;
    if (layer.kind === 'background') out = { input: await sharp(src).resize(canvas, canvas, { fit: 'cover' }).png().toBuffer(), left: 0, top: 0 };
    else {
      const bw = Math.max(1, Math.round(layer.box.w * canvas));
      const bh = Math.max(1, Math.round(layer.box.h * canvas));
      const img = await sharp(src).resize(bw, bh, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
      out = { input: img, left: Math.round(layer.box.x * canvas), top: Math.round(layer.box.y * canvas) };
    }
    cache.set(k, out);
    return out;
  };
  await mkdir(path.dirname(absPath(`${pdir(p)}/items/x`)), { recursive: true });
  for (;;) {
    const rows = await query('SELECT idx, prompt FROM ai_project_items WHERE project_id = ? AND file IS NULL ORDER BY idx LIMIT 50', [p.id]);
    if (!rows.length) break;
    for (const r of rows) {
      const ids = j(r.prompt, []);
      const parts = [];
      for (const oid of ids) {
        const x = byId.get(oid);
        if (x?.file) parts.push(await part(x.layer, x.file));
      }
      const buf = await sharp({ create: { width: canvas, height: canvas, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
        .composite(parts)
        .png()
        .toBuffer();
      const rel = `${pdir(p)}/items/${r.idx}.png`;
      await saveFile(rel, buf);
      await query('UPDATE ai_project_items SET file = ? WHERE project_id = ? AND idx = ?', [rel, p.id, r.idx]);
    }
    const [{ n }] = await query('SELECT COUNT(*) AS n FROM ai_project_items WHERE project_id = ? AND file IS NOT NULL', [p.id]);
    await query('UPDATE ai_projects SET progress = ? WHERE id = ?', [Number(n), p.id]);
  }
}

// ── variations ──

function fillTemplate(template, picks) {
  return template.replace(/\{([a-z0-9_]+)\}/gi, (m, k) => (picks[k.toLowerCase()] !== undefined ? picks[k.toLowerCase()] : m));
}

/**
 * variations / remix: makes the list of NFTs (prompt + attributes each; remix: the image each one starts
 * from, and your originals first when you keep them). Nothing is generated or charged yet.
 */
export async function planItems(user, id, body) {
  const p = await getProject(user, id);
  if (!isVar(p.mode)) throw new AiError('Only prompt-variation collections are planned');
  const size = Math.round(Number(body?.size));
  if (!(size >= 1 && size <= MAX_SIZE)) throw new AiError(`Size: 1 to ${MAX_SIZE.toLocaleString('en-US')}`);
  const config = j(p.config, {});
  if (!config.template) throw new AiError('Write the prompt template');
  checkTemplate(config);
  const refs = p.mode === 'remix' ? config.refs ?? [] : [];
  if (p.mode === 'remix' && !refs.length) throw new AiError('Add at least one of your images first');
  const originals = p.mode === 'remix' && config.includeOriginals ? refs : [];
  if (size + originals.length > MAX_SIZE) throw new AiError(`Up to ${MAX_SIZE.toLocaleString('en-US')} NFTs, your originals included`);
  await notBusy(p);
  const slots = (config.slots ?? []).filter((s) => config.template.toLowerCase().includes(`{${s.key}}`));
  for (const s of slots) if (!s.options.length) throw new AiError(`${s.trait} has no options`);
  const layers = slots.map((s) => ({ rk: s.key, options: s.options.map((o, i) => ({ ...o, id: String(i), rk: o.value })) }));
  const rules = config.rules ?? [];
  // Repeats are allowed when there are fewer combinations than NFTs (each run still makes a different image).
  let combos = [];
  while (combos.length < size) {
    const more = pickCombos(layers, size - combos.length, rules, { fewer: true });
    if (!more.length) throw new AiError('Your trait rules rule out every combination. Loosen one.');
    combos = combos.concat(more);
  }
  // remix: which of your images each NFT starts from (spread evenly in a shuffled order, or at random).
  const order = [...refs].sort(() => Math.random() - 0.5);
  const refFor = (k) => (!refs.length ? null : config.refStrategy === 'random' ? refs[Math.floor(Math.random() * refs.length)] : order[k % order.length]);
  await query('DELETE FROM ai_project_items WHERE project_id = ?', [p.id]);
  await removeTree(`${pdir(p)}/items`);
  for (let i = 0; i < originals.length; i++) {
    await query('INSERT INTO ai_project_items (project_id, idx, file, attributes, ref_file) VALUES (?, ?, ?, ?, ?)', [p.id, i, originals[i], '[]', originals[i]]);
  }
  const first = originals.length;
  for (let i = 0; i < combos.length; i += 500) {
    const chunk = combos.slice(i, i + 500);
    await query(
      `INSERT INTO ai_project_items (project_id, idx, attributes, prompt, ref_file) VALUES ${chunk.map(() => '(?, ?, ?, ?, ?)').join(',')}`,
      chunk.flatMap((c, k) => {
        const picks = Object.fromEntries(slots.map((s, si) => [s.key, c[si].value]));
        const attrs = slots.map((s, si) => ({ trait_type: s.trait, value: c[si].value.slice(0, 64) }));
        return [p.id, first + i + k, JSON.stringify(attrs), fillTemplate(config.template, picks).slice(0, 2000), refFor(i + k)];
      })
    );
  }
  await query('UPDATE ai_projects SET size = ?, zip_file = NULL WHERE id = ?', [first + size, p.id]);
  await touch(p.id);
  return projectView(await getProject(user, id));
}

function checkTemplate(config) {
  const keys = [...config.template.matchAll(/\{([a-z0-9_]+)\}/gi)].map((m) => m[1].toLowerCase());
  const missing = keys.filter((k) => !(config.slots ?? []).some((s) => s.key === k));
  if (missing.length) throw new AiError(`The template uses {${missing[0]}} but there's no list for it`);
}

onJobFinished('item', async (job, ok) => {
  if (!ok || !job.project_id) return;
  const file = j(job.outputs, [])[0]?.file;
  if (!file) return;
  // Only the newest run for that NFT counts.
  const [latest] = await query("SELECT id FROM ai_jobs WHERE project_id = ? AND purpose = 'item' AND ref = ? ORDER BY created_at DESC LIMIT 1", [job.project_id, job.ref]);
  if (latest?.id !== job.id) return;
  await query('UPDATE ai_project_items SET file = ?, job_id = ?, upscaled = 0 WHERE project_id = ? AND idx = ?', [file, job.id, job.project_id, Number(job.ref)]);
  await query("UPDATE ai_projects SET status = 'DRAFT' WHERE id = ? AND status = 'GENERATING'", [job.project_id]);
});

/** NFTs being made or upscaled are matched to their place by number: nothing may move under them. */
async function notBusy(p) {
  const rows = await query("SELECT purpose, COUNT(*) AS n FROM ai_jobs WHERE project_id = ? AND purpose IN ('item', 'upscale') AND status IN ('QUEUED', 'RUNNING') GROUP BY purpose", [p.id]);
  const n = Object.fromEntries(rows.map((r) => [r.purpose, Number(r.n)]));
  if (n.item) throw new AiError('Wait for the NFTs being made to finish');
  if (n.upscale) throw new AiError('Wait for the upscaling to finish');
}

// ── upscaling: sharper, bigger NFTs before packing (optional) ──

const MAX_SIDE = 4096;

/** The upscaler the admin picked, with the factors it offers. */
async function upscaler() {
  const s = await getSettings();
  if (!s.aiUpscaleModel) return null;
  const m = await getModel(s.aiUpscaleModel, { enabledOnly: false });
  if (!m || !m.priceable || m.status === 'gone') return null;
  const field = m.fields.find((f) => f.type === 'image' && /(^|_)image_url$|^image$/.test(f.key)) ?? m.fields.find((f) => f.type === 'image');
  if (!field) return null;
  const ff = m.fields.find((f) => UPSCALE_KEYS.includes(f.key) && ['number', 'integer', 'enum'].includes(f.type));
  let factors = [];
  if (ff?.type === 'enum') factors = ff.options.map(Number).filter((n) => Number.isInteger(n) && n >= 2 && n <= 8);
  else if (ff) {
    const lo = Math.max(2, Number(ff.min ?? 1));
    const hi = Math.min(8, Number(ff.max ?? 4));
    factors = [2, 3, 4, 6, 8].filter((n) => n >= lo && n <= hi);
  }
  return { model: m, field: field.key, factorKey: factors.length ? ff.key : null, factors };
}

/** For the page: the upscaler's name, price and factors (null when there's none). */
async function upscalerView() {
  const up = await upscaler();
  return up ? { name: up.model.name, price: up.model.price ?? null, factors: up.factors } : null;
}

async function upscalePlan(user, p, body) {
  const up = await upscaler();
  if (!up) throw new AiError("Upscaling isn't available right now");
  const factor = up.factors.length ? (up.factors.includes(Number(body?.factor)) ? Number(body.factor) : up.factors[0]) : null;
  const busy = new Set(
    (await query("SELECT ref FROM ai_jobs WHERE project_id = ? AND purpose IN ('item', 'upscale') AND status IN ('QUEUED', 'RUNNING')", [p.id])).map((r) => r.ref)
  );
  const rows = (await query('SELECT idx, file FROM ai_project_items WHERE project_id = ? AND file IS NOT NULL AND upscaled = 0 ORDER BY idx', [p.id])).filter((r) => !busy.has(String(r.idx)));
  if (!rows.length) throw new AiError(busy.size ? 'Wait for the NFTs being made to finish' : 'Every NFT is already upscaled');
  // Priced per image size (bigger images cost more to upscale).
  const charges = new Map();
  const runs = [];
  let total = 0;
  for (const r of rows) {
    const meta = await sharp(absPath(r.file))
      .metadata()
      .catch(() => null);
    if (!meta?.width) throw new AiError(`NFT #${Number(r.idx) + 1}'s image is missing. Make it again.`);
    if (factor && Math.max(meta.width, meta.height) * factor > MAX_SIDE) {
      throw new AiError(
        up.factors.some((f) => Math.max(meta.width, meta.height) * f <= MAX_SIDE)
          ? `At ${factor}× some NFTs would be over ${MAX_SIDE} px. Pick a smaller size.`
          : `Your NFTs are already big (${meta.width} × ${meta.height}); upscaling would make them over ${MAX_SIDE} px.`
      );
    }
    const raw = { [up.field]: r.file };
    if (up.factorKey) raw[up.factorKey] = factor;
    const input = cleanInput(user, up.model, raw);
    const key = `${meta.width}x${meta.height}`;
    if (!charges.has(key)) charges.set(key, (await quoteRun(up.model, input)).charge);
    total += charges.get(key);
    runs.push({ idx: Number(r.idx), file: r.file, input });
  }
  return { up, factor, runs, total };
}

export async function upscaleEstimate(user, id, body) {
  const p = await getProject(user, id);
  const pl = await upscalePlan(user, p, body);
  const acct = await account(user.id);
  return { items: pl.runs.length, factor: pl.factor, total: pl.total, balance: acct.balance, enough: acct.balance >= pl.total };
}

/** Queues (and charges) an upscale run for every NFT not upscaled yet. */
export async function upscale(user, id, body) {
  const p = await getProject(user, id);
  if (p.status === 'RENDERING') throw new AiError('Wait for the current step to finish');
  const pl = await upscalePlan(user, p, body);
  const acct = await account(user.id);
  if (acct.balance < pl.total) throw new AiError('Not enough AI credits for this step. Add credits to continue.');
  for (const r of pl.runs) {
    // The job keeps the image it started from, so a re-rolled NFT isn't swapped for an old upscale.
    await createJob(user, pl.up.model, r.input, { projectId: p.id, purpose: 'upscale', ref: String(r.idx), prompt: r.file });
  }
  await query("UPDATE ai_projects SET zip_file = NULL, status = 'GENERATING' WHERE id = ?", [p.id]);
  await touch(p.id);
  return { queued: pl.runs.length, project: await projectView(await getProject(user, id)) };
}

onJobFinished('upscale', async (job, ok) => {
  if (!job.project_id) return;
  const file = ok ? j(job.outputs, [])[0]?.file : null;
  if (file) {
    await query('UPDATE ai_project_items SET file = ?, upscaled = 1 WHERE project_id = ? AND idx = ? AND file = ?', [file, job.project_id, Number(job.ref), job.prompt]);
  }
  await query(
    "UPDATE ai_projects p SET status = 'DRAFT' WHERE id = ? AND status = 'GENERATING' AND NOT EXISTS (SELECT 1 FROM ai_jobs j WHERE j.project_id = p.id AND j.status IN ('QUEUED', 'RUNNING') AND j.id <> ?)",
    [job.project_id, job.id]
  );
});

// ── items (all modes) ──

export async function setItem(user, id, idx, body) {
  const p = await getProject(user, id);
  const [it] = await query('SELECT idx FROM ai_project_items WHERE project_id = ? AND idx = ?', [p.id, Number(idx)]);
  if (!it) throw new AiError('Not found');
  const sets = [];
  const args = [];
  if (body?.attributes !== undefined) {
    const attrs = (Array.isArray(body.attributes) ? body.attributes : [])
      .slice(0, 30)
      .map((a) => ({ trait_type: str(a?.trait_type, 64), value: str(a?.value, 64) }))
      .filter((a) => a.trait_type && a.value);
    sets.push('attributes = ?');
    args.push(JSON.stringify(attrs));
  }
  if (body?.prompt !== undefined && isVar(p.mode)) {
    const [cur] = await query('SELECT prompt FROM ai_project_items WHERE project_id = ? AND idx = ?', [p.id, Number(idx)]);
    // Your originals (remix) have no prompt and keep none.
    if (cur?.prompt) {
      const prompt = str(body.prompt, 2000);
      if (!prompt) throw new AiError('The prompt is empty');
      sets.push('prompt = ?');
      args.push(prompt);
    }
  }
  if (body?.name !== undefined) {
    // Blank: the numbered name ("Name #N").
    sets.push('name = ?');
    args.push(fitName(body.name) || null);
  }
  if (body?.description !== undefined) {
    // Blank: the collection description.
    sets.push('description = ?');
    args.push(str(body.description, 1000) || null);
  }
  if (sets.length) await query(`UPDATE ai_project_items SET ${sets.join(', ')} WHERE project_id = ? AND idx = ?`, [...args, p.id, Number(idx)]);
  await query('UPDATE ai_projects SET zip_file = NULL WHERE id = ?', [p.id]);
  return projectView(await getProject(user, id));
}

/** freeform: adds images you made or uploaded (copied into the collection). */
export async function addItems(user, id, body) {
  const p = await getProject(user, id);
  if (p.mode !== 'freeform') throw new AiError('Only freeform collections take picked images');
  const files = (Array.isArray(body?.files) ? body.files : []).map(String).slice(0, 500);
  if (!files.length) throw new AiError('Pick some images');
  const [{ n }] = await query('SELECT COUNT(*) AS n FROM ai_project_items WHERE project_id = ?', [p.id]);
  if (Number(n) + files.length > MAX_SIZE) throw new AiError(`Up to ${MAX_SIZE.toLocaleString('en-US')} NFTs`);
  let idx = Number(n);
  for (const f of files) {
    if (!f.startsWith(`${userDir(user.id)}/`) || f.includes('..')) throw new AiError("One of the images isn't yours or has expired");
    const ext = (f.split('.').pop() || 'png').toLowerCase();
    const rel = `${pdir(p)}/items/${randomName()}.${ext}`;
    try {
      await mkdir(path.dirname(absPath(rel)), { recursive: true });
      await copyFile(absPath(f), absPath(rel));
    } catch {
      throw new AiError('One of the images has expired');
    }
    await query('INSERT INTO ai_project_items (project_id, idx, file, attributes) VALUES (?, ?, ?, ?)', [p.id, idx++, rel, '[]']);
  }
  await query('UPDATE ai_projects SET size = ?, zip_file = NULL WHERE id = ?', [idx, p.id]);
  await touch(p.id);
  return projectView(await getProject(user, id));
}

/** freeform / remix: removes one NFT (the rest move up). */
export async function removeItem(user, id, idx) {
  const p = await getProject(user, id);
  if (p.mode !== 'freeform' && p.mode !== 'remix') throw new AiError('NFTs in this collection come from its list. Make a new list instead.');
  if (p.status === 'RENDERING') throw new AiError('Wait for the current step to finish');
  await notBusy(p);
  const i = Number(idx);
  const r = await query('DELETE FROM ai_project_items WHERE project_id = ? AND idx = ?', [p.id, i]);
  if (!r.affectedRows) throw new AiError('Not found');
  await query('UPDATE ai_project_items SET idx = idx - 1 WHERE project_id = ? AND idx > ? ORDER BY idx', [p.id, i]);
  await query('UPDATE ai_projects SET size = GREATEST(size - 1, 0), zip_file = NULL WHERE id = ?', [p.id]);
  return projectView(await getProject(user, id));
}

/** freeform: moves one NFT to a new position. */
export async function moveItem(user, id, from, to) {
  const p = await getProject(user, id);
  if (p.status === 'RENDERING') throw new AiError('Wait for the current step to finish');
  await notBusy(p);
  const [{ n }] = await query('SELECT COUNT(*) AS n FROM ai_project_items WHERE project_id = ?', [p.id]);
  const a = Number(from);
  const b = Math.max(0, Math.min(Number(n) - 1, Number(to)));
  if (!(a >= 0 && a < Number(n)) || a === b) return projectView(p);
  await query('UPDATE ai_project_items SET idx = ? WHERE project_id = ? AND idx = ?', [MAX_SIZE + 1, p.id, a]);
  if (a < b) await query('UPDATE ai_project_items SET idx = idx - 1 WHERE project_id = ? AND idx > ? AND idx <= ? ORDER BY idx', [p.id, a, b]);
  else await query('UPDATE ai_project_items SET idx = idx + 1 WHERE project_id = ? AND idx >= ? AND idx < ? ORDER BY idx DESC', [p.id, b, a]);
  await query('UPDATE ai_project_items SET idx = ? WHERE project_id = ? AND idx = ?', [b, p.id, MAX_SIZE + 1]);
  await query('UPDATE ai_projects SET zip_file = NULL WHERE id = ?', [p.id]);
  return projectView(await getProject(user, id));
}

// ── collection art ──

const ART = { cover: 'cover_file', banner: 'banner_file', hidden: 'hidden_file' };

async function setArt(p, kind, rel) {
  await query(`UPDATE ai_projects SET ${ART[kind]} = ?, zip_file = NULL WHERE id = ?`, [rel, p.id]);
}

async function collage(p, width, height) {
  const rows = await query('SELECT file FROM ai_project_items WHERE project_id = ? AND file IS NOT NULL ORDER BY RAND() LIMIT 24', [p.id]);
  if (!rows.length) throw new AiError('Make some NFTs first');
  const tile = Math.ceil(Math.sqrt((width * height) / Math.min(rows.length, width >= height * 2 ? 24 : 9)));
  const cols = Math.ceil(width / tile);
  const lines = Math.ceil(height / tile);
  const parts = [];
  let k = 0;
  for (let y = 0; y < lines; y++) {
    for (let x = 0; x < cols; x++) {
      const f = rows[k++ % rows.length].file;
      parts.push({ input: await sharp(await readFile(absPath(f))).resize(tile, tile, { fit: 'cover' }).png().toBuffer(), left: x * tile, top: y * tile });
    }
  }
  const big = await sharp({ create: { width: cols * tile, height: lines * tile, channels: 4, background: '#ffffff' } }).composite(parts).png().toBuffer();
  return sharp(big).resize(width, height, { fit: 'cover' }).png().toBuffer();
}

/**
 * Body: { kind: cover | banner | hidden, source: item | file | generate | collage | blur | none, idx?, file?, prompt? }.
 * generate is charged like any run (banner wide, cover and hidden square).
 */
export async function art(user, id, body) {
  const p = await getProject(user, id);
  const kind = body?.kind;
  if (!ART[kind]) throw new AiError('Pick cover, banner or hidden image');
  const source = body?.source;
  const dir = `${pdir(p)}/art`;
  if (source === 'none') {
    if (kind === 'cover') throw new AiError('The collection needs a cover');
    await setArt(p, kind, null);
  } else if (source === 'item') {
    const [it] = await query('SELECT file FROM ai_project_items WHERE project_id = ? AND idx = ?', [p.id, Number(body?.idx)]);
    if (!it?.file) throw new AiError('That NFT has no image yet');
    const ext = it.file.split('.').pop();
    const rel = `${dir}/${kind}-${randomName()}.${ext}`;
    await saveFile(rel, await readFile(absPath(it.file)));
    await setArt(p, kind, rel);
  } else if (source === 'file') {
    const f = String(body?.file ?? '');
    if (!f.startsWith(`${userDir(user.id)}/`) || f.includes('..')) throw new AiError("That image isn't yours or has expired");
    const ext = f.split('.').pop();
    const rel = `${dir}/${kind}-${randomName()}.${ext}`;
    await saveFile(rel, await readFile(absPath(f)).catch(() => {
      throw new AiError('That image has expired');
    }));
    await setArt(p, kind, rel);
  } else if (source === 'collage') {
    const [w, h] = kind === 'banner' ? [1500, 500] : [1000, 1000];
    const rel = `${dir}/${kind}-${randomName()}.png`;
    await saveFile(rel, await collage(p, w, h));
    await setArt(p, kind, rel);
  } else if (source === 'blur') {
    if (kind !== 'hidden') throw new AiError('Only the hidden image can be a blurred cover');
    if (!p.cover_file) throw new AiError('Set the cover first');
    const rel = `${dir}/hidden-${randomName()}.png`;
    await saveFile(rel, await sharp(await readFile(absPath(p.cover_file))).resize(1000, 1000, { fit: 'cover' }).blur(40).modulate({ brightness: 0.9 }).png().toBuffer());
    await setArt(p, kind, rel);
  } else if (source === 'generate') {
    const config = j(p.config, {});
    const model = await getModel(body?.model || config.model);
    if (!model) throw new AiError('Pick a model first (the one chosen is switched off)');
    const prompt = str(body?.prompt, 1500);
    if (!prompt) throw new AiError('Write a prompt');
    const params = { ...(body?.model && body.model !== config.model ? {} : config.params ?? {}) };
    const sizeField = model.fields.find((f) => f.key === 'image_size');
    const arField = model.fields.find((f) => f.key === 'aspect_ratio');
    if (kind === 'banner') {
      if (sizeField?.options?.includes('landscape_16_9')) params.image_size = 'landscape_16_9';
      else if (arField?.options?.includes('21:9')) params.aspect_ratio = '21:9';
      else if (arField?.options?.includes('16:9')) params.aspect_ratio = '16:9';
    } else {
      if (sizeField?.options?.includes('square_hd')) params.image_size = 'square_hd';
      else if (arField?.options?.includes('1:1')) params.aspect_ratio = '1:1';
    }
    const style = await styleForRun(user, config.style, model);
    // From your images: the art starts from your first image too, so it shows the same character.
    let refExtra = {};
    if (p.mode === 'remix' && model.takesImages && config.refs?.length) {
      try {
        refExtra = refParams(model, config.refs[0]);
      } catch {
        refExtra = {};
      }
    }
    const input = runInput(user, model, { params }, prompt, refExtra);
    if (body?.quote) {
      const { charge } = await quoteRun(model, input);
      const acct = await account(user.id);
      return { quote: { total: charge, balance: acct.balance, enough: acct.balance >= charge } };
    }
    await createJob(user, model, input, { projectId: p.id, purpose: kind, ref: kind, prompt, style });
  } else throw new AiError('Bad request');
  await touch(p.id);
  return projectView(await getProject(user, id));
}

onJobFinished(['cover', 'banner', 'hidden'], async (job, ok) => {
  if (!ok || !job.project_id) return;
  const file = j(job.outputs, [])[0]?.file;
  if (!file) return;
  const [p] = await query('SELECT * FROM ai_projects WHERE id = ?', [job.project_id]);
  if (!p) return;
  let buf = await readFile(absPath(file));
  if (job.purpose === 'banner') buf = await sharp(buf).resize(1500, 500, { fit: 'cover' }).png().toBuffer();
  const rel = `${pdir(p)}/art/${job.purpose}-${randomName()}.png`;
  await saveFile(rel, job.purpose === 'banner' ? buf : await sharp(buf).png().toBuffer());
  await setArt(p, job.purpose, rel);
});

// ── the zip ──

/** Checks everything is there, then builds the zip in the background. */
export async function buildZip(user, id) {
  const p = await getProject(user, id);
  if (p.status === 'RENDERING') throw new AiError('Already working on it');
  const [{ n, missing }] = await query('SELECT COUNT(*) AS n, SUM(file IS NULL) AS missing FROM ai_project_items WHERE project_id = ?', [p.id]);
  if (!Number(n)) throw new AiError('The collection has no NFTs yet');
  if (Number(missing)) throw new AiError(`${Number(missing)} NFT${Number(missing) === 1 ? ' is' : 's are'} still being made or failed. Re-roll or wait.`);
  if (!p.cover_file) throw new AiError('Set the collection cover first');
  await notBusy(p);
  await query("UPDATE ai_projects SET status = 'RENDERING', progress = 0, progress_total = ?, message = 'Packing the zip', zip_file = NULL WHERE id = ?", [Number(n), p.id]);
  runBackground(p.id);
  return projectView(await getProject(user, id));
}

const csvCell = (v) => {
  const t = String(v ?? '');
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

async function writeZip(p) {
  const items = await query('SELECT idx, file, name, description, attributes FROM ai_project_items WHERE project_id = ? ORDER BY idx', [p.id]);
  const config = j(p.config, {});
  const rel = `${pdir(p)}/collection-${randomName()}.zip`;
  const out = absPath(rel);
  await mkdir(path.dirname(out), { recursive: true });
  const zip = new yazl.ZipFile();
  const done = new Promise((resolve, reject) => {
    const ws = createWriteStream(out);
    ws.once('close', resolve);
    ws.once('error', reject);
    zip.outputStream.once('error', reject);
    zip.outputStream.pipe(ws);
  });
  const ext = (f) => (f.split('.').pop() || 'png').toLowerCase().replace('jpeg', 'jpg');
  const opts = { compress: false, mtime: new Date() };
  // Every NFT's metadata in one spreadsheet too (handy for checking, or for other marketplaces).
  const traitTypes = [];
  for (const it of items) for (const a of j(it.attributes, [])) if (a?.trait_type && !traitTypes.includes(a.trait_type)) traitTypes.push(a.trait_type);
  const csv = [['file', 'name', 'description', ...traitTypes].map(csvCell).join(',')];
  for (const it of items) {
    const image = `images/${it.idx}.${ext(it.file)}`;
    const attributes = j(it.attributes, []);
    const meta = { name: it.name || itemName(p.name, Number(it.idx) + 1), description: it.description || p.description || '', image: image.split('/')[1], attributes };
    if (config.symbol) meta.symbol = config.symbol;
    zip.addFile(absPath(it.file), image, opts);
    zip.addBuffer(Buffer.from(JSON.stringify(meta, null, 2)), `metadata/${it.idx}.json`, { mtime: new Date() });
    const by = new Map(attributes.map((a) => [a.trait_type, a.value]));
    csv.push([image, meta.name, meta.description, ...traitTypes.map((t) => by.get(t) ?? '')].map(csvCell).join(','));
  }
  zip.addBuffer(Buffer.from(`${csv.join('\r\n')}\r\n`), 'metadata.csv', { mtime: new Date() });
  zip.addFile(absPath(p.cover_file), `collection.${ext(p.cover_file)}`, opts);
  const cmeta = { name: p.name, description: p.description || '', image: `collection.${ext(p.cover_file)}` };
  if (config.symbol) cmeta.symbol = config.symbol;
  zip.addBuffer(Buffer.from(JSON.stringify(cmeta, null, 2)), 'collection.json', { mtime: new Date() });
  if (p.banner_file) zip.addFile(absPath(p.banner_file), `banner.${ext(p.banner_file)}`, opts);
  if (p.hidden_file) zip.addFile(absPath(p.hidden_file), `hidden.${ext(p.hidden_file)}`, opts);
  zip.end();
  await done;
  // Older zips of this collection go.
  if (p.zip_file && p.zip_file !== rel) await removeTree(p.zip_file);
  const { size } = await stat(out);
  await query("UPDATE ai_projects SET zip_file = ?, zip_bytes = ?, status = 'READY', message = NULL, progress = progress_total WHERE id = ?", [rel, size, p.id]);
}

// ── NFT metadata written by the AI writer (looking at each NFT) ──

const META_MSG = 'Writing metadata';

function metaWant(p, body) {
  const want = { names: Boolean(body?.names), descriptions: Boolean(body?.descriptions), traits: Boolean(body?.traits), overwrite: Boolean(body?.overwrite) };
  // Trait layers and template lists already give every NFT exact traits.
  if (p.mode === 'traits' || p.mode === 'variations') want.traits = false;
  if (!want.names && !want.descriptions && !want.traits) throw new AiError('Pick what the AI should write');
  return want;
}

/** The NFTs the writer would fill in: made ones missing what's asked (or all of them, to rewrite). */
async function metaTargets(p, want, { afterIdx = -1, limit = null } = {}) {
  const missing = [];
  if (want.names) missing.push('name IS NULL');
  if (want.descriptions) missing.push('description IS NULL');
  if (want.traits) missing.push("(attributes IS NULL OR JSON_LENGTH(attributes) = 0)");
  const where = `project_id = ? AND file IS NOT NULL AND idx > ?${want.overwrite ? '' : ` AND (${missing.join(' OR ')})`}`;
  if (limit == null) {
    const [{ n }] = await query(`SELECT COUNT(*) AS n FROM ai_project_items WHERE ${where}`, [p.id, afterIdx]);
    return Number(n);
  }
  return query(`SELECT idx, file, name, description, attributes FROM ai_project_items WHERE ${where} ORDER BY idx LIMIT ${Number(limit)}`, [p.id, afterIdx]);
}

/** What writing the metadata would cost at most: one writer use per few NFTs. */
export async function metaEstimate(user, id, body) {
  const p = await getProject(user, id);
  const want = metaWant(p, body);
  const items = await metaTargets(p, want);
  if (!items) throw new AiError(want.overwrite ? 'Make some NFTs first' : 'Every NFT already has that. Tick “Rewrite” to write it again.');
  const uses = Math.ceil(items / META_BATCH);
  const acct = await account(user.id);
  const max = await writerMax();
  return { items, uses, total: uses * max, perUse: max, balance: acct.balance, enough: acct.balance >= max };
}

/** Starts writing the metadata in the background (charged per use, as it goes). */
export async function startMeta(user, id, body) {
  const p = await getProject(user, id);
  if (p.status === 'RENDERING') throw new AiError('Wait for the current step to finish');
  const want = metaWant(p, body);
  const n = await metaTargets(p, want);
  if (!n) throw new AiError('Every NFT already has that');
  const acct = await account(user.id);
  if (acct.balance < (await writerMax())) throw new AiError('Not enough AI credits for this step. Add credits to continue.');
  const config = { ...j(p.config, {}), metaJob: want };
  await query("UPDATE ai_projects SET config = ?, status = 'RENDERING', progress = 0, progress_total = ?, message = ?, zip_file = NULL WHERE id = ?", [
    JSON.stringify(config),
    n,
    META_MSG,
    p.id,
  ]);
  runBackground(p.id);
  return projectView(await getProject(user, id));
}

async function writeMeta(p) {
  const config = j(p.config, {});
  const want = config.metaJob ?? { names: true, descriptions: true, traits: false, overwrite: false };
  const user = { id: Number(p.user_id) };
  const ctx = await projectContext(user, p.id);
  const schema = await traitSchema(p.id);
  // Names stay unique across the collection.
  const taken = new Set((await query('SELECT name FROM ai_project_items WHERE project_id = ? AND name IS NOT NULL', [p.id])).map((r) => r.name.toLowerCase()));
  // Carries on after a restart from the last NFT done.
  let after = Number.isInteger(want.after) ? want.after : -1;
  let done = Number(p.progress) || 0;
  for (;;) {
    const batch = await metaTargets(p, want, { afterIdx: after, limit: META_BATCH });
    if (!batch.length) break;
    after = Number(batch[batch.length - 1].idx);
    let out;
    try {
      out = await describe(user, ctx, batch, want, schema);
    } catch (e) {
      if (e instanceof AiError) {
        const left = await metaTargets(p, want, { afterIdx: Number(batch[0].idx) - 1 });
        await query("UPDATE ai_projects SET status = 'FAILED', message = ? WHERE id = ?", [
          `Stopped with ${left.toLocaleString('en-US')} NFT${left === 1 ? '' : 's'} to go: ${e.message} Run it again to carry on.`.slice(0, 300),
          p.id,
        ]);
        return;
      }
      throw e;
    }
    for (const r of out) {
      const row = batch.find((b) => Number(b.idx) === r.idx);
      const sets = [];
      const args = [];
      if (r.name && (want.overwrite || !row.name)) {
        if (row.name) taken.delete(row.name.toLowerCase());
        let name = fitName(r.name);
        for (let k = 2; taken.has(name.toLowerCase()) && k < 1000; k++) name = fitName(`${r.name.slice(0, 26)} ${k}`);
        taken.add(name.toLowerCase());
        sets.push('name = ?');
        args.push(name);
      }
      if (r.description && (want.overwrite || !row.description)) {
        sets.push('description = ?');
        args.push(r.description);
      }
      if (r.attributes?.length && (want.overwrite || !j(row.attributes, []).length)) {
        sets.push('attributes = ?');
        args.push(JSON.stringify(r.attributes));
      }
      if (sets.length) await query(`UPDATE ai_project_items SET ${sets.join(', ')} WHERE project_id = ? AND idx = ?`, [...args, p.id, r.idx]);
    }
    done += batch.length;
    await query("UPDATE ai_projects SET progress = ?, config = JSON_SET(config, '$.metaJob.after', ?) WHERE id = ?", [done, after, p.id]);
  }
  await query("UPDATE ai_projects SET status = 'DRAFT', message = NULL, progress = progress_total WHERE id = ?", [p.id]);
}

/** How often each trait value shows up across the collection. */
export async function rarity(user, id) {
  const p = await getProject(user, id);
  const rows = await query('SELECT attributes FROM ai_project_items WHERE project_id = ?', [p.id]);
  const map = new Map();
  for (const r of rows) {
    for (const a of j(r.attributes, [])) {
      if (!a?.trait_type) continue;
      if (!map.has(a.trait_type)) map.set(a.trait_type, new Map());
      const vals = map.get(a.trait_type);
      vals.set(String(a.value), (vals.get(String(a.value)) ?? 0) + 1);
    }
  }
  const total = rows.length;
  return {
    total,
    traits: [...map.entries()].map(([trait, vals]) => ({
      trait,
      values: [...vals.entries()].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, count, pct: total ? Math.round((count / total) * 1000) / 10 : 0 })),
    })),
  };
}

// ── background steps (stacking, zipping, metadata); resumed after a restart ──

// Shared by every copy of this module in the process (routes and the worker each load one).
const active = (globalThis.__cbAiActive ??= new Set());
function runBackground(id) {
  if (active.has(id)) return;
  active.add(id);
  (async () => {
    try {
      const [p] = await query('SELECT * FROM ai_projects WHERE id = ?', [id]);
      if (!p || p.status !== 'RENDERING') return;
      if (p.message === 'Packing the zip') await writeZip(p);
      else if (p.message === META_MSG) await writeMeta(p);
      else {
        await stackAll(p);
        await query("UPDATE ai_projects SET status = 'DRAFT', message = NULL WHERE id = ?", [id]);
      }
    } catch (e) {
      console.error('[ai] project', id, e?.message ?? e);
      await query("UPDATE ai_projects SET status = 'FAILED', message = ? WHERE id = ?", [String(e?.message ?? 'Failed').slice(0, 300), id]).catch(() => undefined);
    } finally {
      active.delete(id);
    }
  })();
}

export async function resumeProjects() {
  const rows = await query("SELECT id FROM ai_projects WHERE status = 'RENDERING' LIMIT 20");
  for (const r of rows) runBackground(r.id);
  // A project whose runs all finished goes back to a draft.
  await query(
    "UPDATE ai_projects p SET status = 'DRAFT' WHERE status = 'GENERATING' AND NOT EXISTS (SELECT 1 FROM ai_jobs j WHERE j.project_id = p.id AND j.status IN ('QUEUED', 'RUNNING'))"
  );
}

onJobFinished('__cleanup', async () => {
  const old = await query('SELECT * FROM ai_projects WHERE expires_at < UTC_TIMESTAMP() AND status <> ? LIMIT 100', ['RENDERING']);
  for (const p of old) await purge(p);
});

// ── launch ──

/** Puts the zip on one of your new collections (instead of uploading it). */
export async function attach(user, id, collectionId) {
  const p = await getProject(user, id);
  if (!p.zip_file) throw new AiError('Build the zip first');
  let c;
  try {
    c = await getOwnedCollection(user, collectionId);
  } catch {
    throw new AiError('Collection not found');
  }
  if (!PRE_PAY.includes(c.status)) throw new CollectionError("The zip can't be changed after the launch is paid");
  if (c.status === 'CHECKING') throw new CollectionError('Still checking your last upload. Wait a moment.');
  const dest = path.join(uploadDir(), `${c.id}.zip`);
  await mkdir(uploadDir(), { recursive: true });
  await copyFile(absPath(p.zip_file), dest);
  const { size } = await stat(dest);
  await query(
    "UPDATE collections SET status = 'CHECKING', status_message = NULL, zip_path = ?, zip_bytes = ?, supply = 0, quote = NULL, attempts = 0, retry_at = NULL WHERE id = ?",
    [dest, size, c.id]
  );
  await query('UPDATE ai_projects SET launched_collection_id = ? WHERE id = ?', [c.id, p.id]);
  return { collectionId: c.id };
}

/** Your generator collections that have a zip ready (for the create page). */
export async function readyProjects(user) {
  const rows = await query('SELECT id, name, description, config, size, zip_bytes FROM ai_projects WHERE user_id = ? AND zip_file IS NOT NULL ORDER BY updated_at DESC LIMIT 50', [user.id]);
  return rows.map((r) => ({ id: r.id, name: r.name, description: r.description, symbol: j(r.config, {}).symbol || '', size: Number(r.size), bytes: Number(r.zip_bytes ?? 0) }));
}

