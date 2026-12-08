import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { getPool, query } from '../db';
import { getSettings } from '../settings';
import { AiError } from './errors';
import { getModel } from './catalog';
import { chargeFor, imageCount, providerCost } from './pricing';
import { debit, refund } from './credits';
import { ProviderError, download, result as fetchResult, status as fetchStatus, submit } from './fal';
import { outputImages, outputLora } from './schema.mjs';
import { absPath, extFor, fileUrl, imageSize, referenceImage, removeTree, saveFile, userDir } from './files';

/*
 * One model run ("job"): checked, priced and charged up front, queued with the provider, polled by
 * the worker, and its images saved privately. A run that fails is refunded in full.
 * Jobs (and their files) are deleted after 30 days.
 */

export const KEEP_DAYS = 30;
const MAX_INFLIGHT = () => Math.max(1, Number(process.env.AI_MAX_INFLIGHT || 16));
const RUN_TIMEOUT_MIN = 30;
const TRAIN_TIMEOUT_MIN = 240;
const MAX_PROMPT = 4000;

const j = (v, d) => {
  if (v == null) return d;
  if (typeof v === 'object') return v;
  try {
    return JSON.parse(v);
  } catch {
    return d;
  }
};

// ── content rules ──

// Kept short on purpose: the provider's own safety checker stays on for every run.
const BLOCKED = [
  /\b(nude|nudity|naked|nsfw|porn\w*|sexual|sex|hentai|explicit|topless|genitals?|erotic\w*|fetish)\b/i,
  /\b(child|kid|minor|underage|teen|loli|shota)\w*\b.*\b(nude|naked|sexy|sexual|lingerie)\b/i,
  /\b(gore|beheading|decapitat\w*|dismember\w*|mutilat\w*)\b/i,
  /\b(swastika|nazi|kkk)\b/i,
];

export function checkPrompt(text) {
  const t = String(text ?? '');
  if (BLOCKED.some((r) => r.test(t))) throw new AiError("This prompt isn't allowed. Keep it safe for everyone, with no real people or brands.");
}

// ── inputs ──

/** A file the user may use as an input: one of their own (uploads or results). */
export function ownFile(user, rel) {
  const r = String(rel ?? '');
  if (!r.startsWith(`${userDir(user.id)}/`) || r.includes('..')) throw new AiError("One of the images isn't yours or has expired");
  return r;
}

/**
 * Checks and cleans the user's input against the model's fields. Image fields hold file paths here
 * ({ $file }) and are turned into data at submit time.
 */
export function cleanInput(user, model, raw) {
  const input = {};
  const src = raw && typeof raw === 'object' ? raw : {};
  for (const f of model.fields) {
    if (f.type === 'system' || f.type === 'loras') continue;
    let v = src[f.key];
    if (v === undefined || v === null || v === '') {
      if (f.required) throw new AiError(`${f.label || f.key} is required`);
      continue;
    }
    switch (f.type) {
      case 'text':
      case 'string':
        v = String(v).slice(0, Math.min(Number(f.maxLength) || MAX_PROMPT, MAX_PROMPT));
        break;
      case 'integer':
      case 'number': {
        let n = Number(v);
        if (!Number.isFinite(n)) throw new AiError(`${f.label || f.key} must be a number`);
        if (f.type === 'integer') n = Math.round(n);
        if (f.min != null && n < f.min) n = Number(f.min);
        if (f.max != null && n > f.max) n = Number(f.max);
        v = n;
        break;
      }
      case 'boolean':
        v = v === true || v === 'true' || v === 1;
        break;
      case 'enum':
        if (!f.options.includes(String(v))) throw new AiError(`${f.label || f.key}: pick one of the options`);
        v = String(v);
        break;
      case 'size':
        if (typeof v === 'object') {
          if (!f.custom) throw new AiError('Pick one of the sizes');
          const w = Math.round(Number(v.width));
          const h = Math.round(Number(v.height));
          if (!(w >= 256 && w <= 4096 && h >= 256 && h <= 4096)) throw new AiError('Width and height: 256 to 4096');
          v = { width: w, height: h };
        } else if (!f.options.includes(String(v))) throw new AiError('Pick one of the sizes');
        break;
      case 'image':
        v = { $file: ownFile(user, v) };
        break;
      case 'images': {
        const list = (Array.isArray(v) ? v : [v]).slice(0, Number(f.max) || 10).map((x) => ({ $file: ownFile(user, x) }));
        if (!list.length) continue;
        v = list;
        break;
      }
      default:
        continue;
    }
    input[f.key] = v;
  }
  for (const k of ['prompt', 'negative_prompt']) if (input[k]) checkPrompt(input[k]);
  return input;
}

/** Pixel count of the images in an input (megapixel-billed models bill inputs too). */
async function inputPixels(input) {
  let px = 0;
  for (const v of Object.values(input)) {
    for (const x of Array.isArray(v) ? v : [v]) {
      if (x && typeof x === 'object' && x.$file) {
        const { width, height } = await imageSize(await readFile(absPath(x.$file)).catch(() => Buffer.alloc(0)));
        // Sent at up to 1536px on the long side.
        if (width && height) {
          const s = Math.min(1, 1536 / Math.max(width, height));
          px += Math.round(width * s) * Math.round(height * s);
        }
      }
    }
  }
  return px;
}

/** Fills { $file } placeholders with data URIs and adds the settings we always send. */
async function providerInput(model, input) {
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    if (Array.isArray(v) && v.some((x) => x?.$file)) {
      out[k] = [];
      for (const x of v) out[k].push(x?.$file ? (await referenceImage(await readFile(absPath(x.$file)))).uri : x);
    } else if (v && typeof v === 'object' && v.$file) {
      out[k] = (await referenceImage(await readFile(absPath(v.$file)))).uri;
    } else out[k] = v;
  }
  const sys = new Set(model.fields.filter((f) => f.type === 'system').map((f) => f.key));
  if (sys.has('enable_safety_checker')) out.enable_safety_checker = true;
  if (sys.has('output_format') && !out.output_format) out.output_format = 'png';
  if (sys.has('sync_mode')) out.sync_mode = false;
  return out;
}

/** Price of a run before it starts: { cost, charge } in USD micro. */
export async function quoteRun(model, input) {
  const s = await getSettings();
  const cost = providerCost(model, input, { inputPixels: await inputPixels(input) });
  return { cost, charge: chargeFor(cost, s.aiMultiplier) };
}

/**
 * Creates (and charges) a run. `input` must already be cleaned. Returns the job id.
 * `extra`: { projectId, purpose, ref, prompt, style: { url, trigger, scale } }.
 */
export async function createJob(user, model, input, extra = {}) {
  const purpose = extra.purpose || 'free';
  const full = { ...input };
  if (extra.style?.url && model.takesLoras) {
    full.loras = [{ path: extra.style.url, scale: Number(extra.style.scale) || 1 }];
    if (full.prompt && extra.style.trigger && !full.prompt.includes(extra.style.trigger)) full.prompt = `${extra.style.trigger}, ${full.prompt}`;
  }
  const { cost, charge } = await quoteRun(model, full);
  const id = randomUUID();
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(
      `INSERT INTO ai_jobs (id, user_id, project_id, purpose, ref, endpoint_id, input, prompt, charge, provider_cost, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP() + INTERVAL ${KEEP_DAYS} DAY)`,
      [id, user.id, extra.projectId ?? null, purpose, extra.ref ?? null, model.id, JSON.stringify(full), String(extra.prompt ?? full.prompt ?? '').slice(0, 2000), charge, cost]
    );
    await debit(user.id, charge, { jobId: id, providerCost: cost, note: `${model.name}` }, conn);
    await conn.commit();
  } catch (e) {
    await conn.rollback().catch(() => undefined);
    throw e;
  } finally {
    conn.release();
  }
  kick();
  return { id, charge };
}

// ── views ──

export function jobView(r) {
  const outputs = j(r.outputs, []);
  return {
    id: r.id,
    model: r.endpoint_id,
    purpose: r.purpose,
    projectId: r.project_id,
    ref: r.ref,
    prompt: r.prompt,
    status: r.status,
    charge: Number(r.charge),
    error: r.error,
    images: outputs.map((o) => ({ file: o.file, url: fileUrl(o.file), width: o.width, height: o.height })),
    createdAt: r.created_at,
    finishedAt: r.finished_at,
    expiresAt: r.expires_at,
  };
}

export async function listJobs(user, { page = 1, ids = null } = {}) {
  if (ids) {
    const list = (Array.isArray(ids) ? ids : String(ids).split(',')).map((x) => String(x).slice(0, 36)).filter(Boolean).slice(0, 100);
    if (!list.length) return [];
    const rows = await query(`SELECT * FROM ai_jobs WHERE user_id = ? AND id IN (${list.map(() => '?').join(',')})`, [user.id, ...list]);
    return rows.map(jobView);
  }
  const p = Math.max(1, Math.min(200, Number(page) || 1));
  const rows = await query(`SELECT * FROM ai_jobs WHERE user_id = ? AND purpose <> 'train' ORDER BY created_at DESC LIMIT 24 OFFSET ${(p - 1) * 24}`, [user.id]);
  return rows.map(jobView);
}

export async function getJob(id) {
  const [r] = await query('SELECT * FROM ai_jobs WHERE id = ?', [String(id ?? '').slice(0, 36)]);
  return r ?? null;
}

// ── finish hooks (projects, styles) ──

const hooks = new Map();
/** fn(job, ok) runs after a job of this purpose finishes. */
export function onJobFinished(purposes, fn) {
  for (const p of [].concat(purposes)) hooks.set(p, fn);
}

async function finished(jobId, ok) {
  const job = await getJob(jobId);
  const fn = job && hooks.get(job.purpose);
  if (fn) {
    try {
      await fn(job, ok);
    } catch (e) {
      console.error('[ai] hook', job.purpose, e?.message ?? e);
    }
  }
}

async function failJob(job, message) {
  const r = await query("UPDATE ai_jobs SET status = 'FAILED', error = ?, finished_at = UTC_TIMESTAMP() WHERE id = ? AND status IN ('QUEUED', 'RUNNING')", [
    String(message || 'Failed').slice(0, 400),
    job.id,
  ]);
  if (!r.affectedRows) return;
  await refund(Number(job.user_id), job.id, Number(job.charge), 'Run failed: credits returned');
  await finished(job.id, false);
}

/** Saves a finished run's images (and a trained style's file). */
async function completeJob(job) {
  const data = await fetchResult(job.response_url);
  const outputs = [];
  let extra = null;
  if (job.purpose === 'train') {
    const lora = outputLora(data);
    if (!lora) throw new ProviderError('The training returned no style file');
    extra = { lora };
  } else {
    const imgs = outputImages(data);
    if (!imgs.length) {
      const flagged = Array.isArray(data?.has_nsfw_concepts) && data.has_nsfw_concepts.some(Boolean);
      throw new ProviderError(flagged ? 'The result was blocked by the safety check' : 'The run returned no images');
    }
    let n = 0;
    for (const im of imgs.slice(0, 16)) {
      const { buf, type } = await download(im.url, 40 * 1024 * 1024);
      const rel = `${userDir(job.user_id)}/j/${job.id}/${n++}.${extFor(im.type || type)}`;
      await saveFile(rel, buf);
      const size = im.width && im.height ? { width: im.width, height: im.height } : await imageSize(buf);
      outputs.push({ file: rel, ...size });
    }
    if (Array.isArray(data?.has_nsfw_concepts) && data.has_nsfw_concepts.length && data.has_nsfw_concepts.every(Boolean)) {
      throw new ProviderError('The result was blocked by the safety check');
    }
  }
  const r = await query("UPDATE ai_jobs SET status = 'DONE', outputs = ?, result = ?, finished_at = UTC_TIMESTAMP() WHERE id = ? AND status = 'RUNNING'", [
    JSON.stringify(outputs),
    extra ? JSON.stringify(extra) : null,
    job.id,
  ]);
  if (r.affectedRows) await finished(job.id, true);
}

// ── worker ──

async function submitQueued() {
  const [{ n }] = await query("SELECT COUNT(*) AS n FROM ai_jobs WHERE status = 'RUNNING'");
  let room = MAX_INFLIGHT() - Number(n);
  if (room <= 0) return;
  // Round-robin across users so one big collection doesn't hold everyone else up.
  const users = await query("SELECT user_id, MIN(created_at) AS first FROM ai_jobs WHERE status = 'QUEUED' GROUP BY user_id ORDER BY first LIMIT 50");
  const picks = [];
  for (let round = 0; room > 0 && round < 50; round++) {
    let any = false;
    for (const u of users) {
      if (room <= 0) break;
      const [job] = await query(`SELECT * FROM ai_jobs WHERE status = 'QUEUED' AND user_id = ? ORDER BY created_at LIMIT 1 OFFSET ${picks.filter((p) => p.user_id === u.user_id).length}`, [
        u.user_id,
      ]);
      if (!job) continue;
      picks.push(job);
      room--;
      any = true;
    }
    if (!any) break;
  }
  for (const job of picks) {
    const model = await getModel(job.endpoint_id, { enabledOnly: false });
    if (!model) {
      await failJob(job, 'This model is no longer available');
      continue;
    }
    try {
      const input = await providerInput(model, j(job.input, {}));
      const s = await submit(job.endpoint_id, input);
      await query("UPDATE ai_jobs SET status = 'RUNNING', request_id = ?, status_url = ?, response_url = ?, attempts = attempts + 1 WHERE id = ? AND status = 'QUEUED'", [
        s.requestId,
        s.statusUrl,
        s.responseUrl,
        job.id,
      ]);
    } catch (e) {
      const permanent = e instanceof AiError || (e instanceof ProviderError && e.status && e.status < 500 && e.status !== 429);
      if (permanent || Number(job.attempts) >= 4) await failJob(job, e.message);
      else await query('UPDATE ai_jobs SET attempts = attempts + 1 WHERE id = ?', [job.id]);
    }
  }
}

async function pollRunning() {
  const rows = await query("SELECT * FROM ai_jobs WHERE status = 'RUNNING' ORDER BY created_at LIMIT 60");
  for (const job of rows) {
    const limitMin = job.purpose === 'train' ? TRAIN_TIMEOUT_MIN : RUN_TIMEOUT_MIN;
    try {
      const st = await fetchStatus(job.status_url);
      if (st.state === 'done') await completeJob(job);
      else if (st.state === 'failed') await failJob(job, st.error);
      else if (Date.now() - new Date(job.created_at).getTime() > limitMin * 60_000) await failJob(job, 'The run took too long');
    } catch (e) {
      if (e instanceof ProviderError && e.status && e.status >= 400 && e.status < 500 && e.status !== 429) await failJob(job, e.message);
      else if (Date.now() - new Date(job.created_at).getTime() > limitMin * 60_000) await failJob(job, 'The run took too long');
    }
  }
}

let lastCleanup = 0;
async function cleanup() {
  if (Date.now() - lastCleanup < 30 * 60_000) return;
  lastCleanup = Date.now();
  const old = await query("SELECT id, user_id FROM ai_jobs WHERE expires_at < UTC_TIMESTAMP() AND status IN ('DONE', 'FAILED') LIMIT 500");
  for (const r of old) {
    await removeTree(`${userDir(r.user_id)}/j/${r.id}`);
    await query('DELETE FROM ai_jobs WHERE id = ?', [r.id]);
  }
  for (const k of ['__cleanup', '__uploads']) {
    const hook = hooks.get(k);
    if (hook) await hook().catch((e) => console.error('[ai] cleanup', e?.message ?? e));
  }
}

// One tick at a time for the whole process (route handlers and the worker load separate copies of this
// module, so the flags live on globalThis).
const g = globalThis;
export async function aiTick() {
  if (g.__cbAiRunning) {
    g.__cbAiAgain = true;
    return;
  }
  g.__cbAiRunning = true;
  try {
    const { settleStaleTopups } = await import('./credits');
    await settleStaleTopups().catch((e) => console.error('[ai] topups', e?.message ?? e));
    if (process.env.FAL_KEY) {
      await submitQueued();
      await pollRunning();
    }
    await cleanup();
  } catch (e) {
    console.error('[ai] tick', e?.message ?? e);
  } finally {
    g.__cbAiRunning = false;
    if (g.__cbAiAgain) {
      g.__cbAiAgain = false;
      setTimeout(() => g.__cbAiTick?.(), 500);
    }
  }
}

/** Nudge the worker (after queueing jobs): always the worker's own copy, which has every finish hook. */
export function kick() {
  if (g.__cbAiTick) setTimeout(() => g.__cbAiTick(), 50);
}

export { imageCount };
