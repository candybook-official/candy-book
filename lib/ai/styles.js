import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import yazl from 'yazl';
import { query } from '../db';
import { getSettings } from '../settings';
import { bunnyDelete, bunnyPut } from '../bunny';
import { AiError } from './errors';
import { enabledTrainers, getModel } from './catalog';
import { account } from './credits';
import { cleanInput, createJob, onJobFinished, ownFile, quoteRun } from './jobs';
import { download } from './fal';
import { absPath, randomName } from './files';

/*
 * Creator styles: a small model add-on (LoRA) trained on 4–50 of the creator's own images, then used
 * with any model that takes styles. Training is charged like any run (provider price × multiplier).
 * The training images are put on the CDN under a random path only while training runs; the trained
 * style file is kept under another random path so models can load it. Styles don't expire.
 */

const MIN_IMAGES = 4;
const MAX_IMAGES = 50;

const view = (r) => ({
  id: r.id,
  name: r.name,
  trigger: r.trigger_word,
  status: r.status,
  images: Number(r.images),
  inference: r.inference_id,
  createdAt: r.created_at,
});

export async function listStyles(user) {
  const rows = await query('SELECT * FROM ai_styles WHERE user_id = ? ORDER BY created_at DESC LIMIT 100', [user.id]);
  return rows.map(view);
}

/** The style to add to a run, or null. Throws if the model can't take styles. */
export async function styleForRun(user, styleId, model) {
  if (!styleId) return null;
  const [s] = await query("SELECT * FROM ai_styles WHERE id = ? AND user_id = ? AND status = 'READY'", [String(styleId).slice(0, 36), user.id]);
  if (!s?.lora_url) throw new AiError("That style isn't ready (or was deleted)");
  if (!model.takesLoras) throw new AiError(`${model.name} can't use styles. Pick a model marked "Styles".`);
  return { url: s.lora_url, trigger: s.trigger_word, scale: 1 };
}

async function trainer() {
  const s = await getSettings();
  if (s.aiTrainerModel) {
    const m = await getModel(s.aiTrainerModel);
    if (m) return m;
  }
  const list = await enabledTrainers();
  if (!list.length) throw new AiError('Style training is not available yet');
  return list[0];
}

const dataField = (m) => m.fields.find((f) => /(images?|training)_?data_?url|images_?zip|data_?url|zip_?url/i.test(f.key));
const triggerField = (m) => m.fields.find((f) => /trigger/i.test(f.key));

function trainInput(user, m, { trigger, url, steps }) {
  const df = dataField(m);
  if (!df) throw new AiError('Style training is not available yet');
  const raw = { [df.key]: url };
  const tf = triggerField(m);
  if (tf) raw[tf.key] = trigger;
  if (m.fields.some((f) => f.key === 'is_style')) raw.is_style = true;
  const sf = m.fields.find((f) => f.key === 'steps');
  if (sf && steps) raw.steps = steps;
  return cleanInput(user, m, raw);
}

function cleanTrigger(t) {
  const v = String(t ?? '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 24);
  if (v.length < 3) throw new AiError('The trigger word: 3 to 24 letters or numbers, like "mystyle"');
  return v;
}

/** Body: { name, trigger, files[], steps?, quote? } */
export async function trainStyle(user, body) {
  const m = await trainer();
  const name = String(body?.name ?? '').trim().slice(0, 60);
  if (!name) throw new AiError('Give the style a name');
  const trigger = cleanTrigger(body?.trigger);
  const files = (Array.isArray(body?.files) ? body.files : []).map((f) => ownFile(user, f));
  if (files.length < MIN_IMAGES || files.length > MAX_IMAGES) throw new AiError(`Use ${MIN_IMAGES} to ${MAX_IMAGES} images`);
  const sf = m.fields.find((f) => f.key === 'steps');
  const steps = sf && body?.steps ? Math.round(Number(body.steps)) : null;
  if (body?.quote) {
    const { charge } = await quoteRun(m, trainInput(user, m, { trigger, url: 'https://example.invalid/x.zip', steps }));
    const acct = await account(user.id);
    return { quote: { total: charge, balance: acct.balance, enough: acct.balance >= charge }, trainer: m.name };
  }
  const [{ n }] = await query("SELECT COUNT(*) AS n FROM ai_styles WHERE user_id = ? AND status = 'TRAINING'", [user.id]);
  if (Number(n) >= 2) throw new AiError('Two styles are already training. Wait for one to finish.');
  // Zip the images (resized to at most 1536px) and put them where the trainer can fetch them.
  const zip = new yazl.ZipFile();
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    zip.outputStream.on('data', (c) => chunks.push(c));
    zip.outputStream.once('end', resolve);
    zip.outputStream.once('error', reject);
  });
  let k = 0;
  for (const f of files) {
    let buf;
    try {
      buf = await sharp(await readFile(absPath(f)))
        .rotate()
        .resize(1536, 1536, { fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer();
    } catch {
      throw new AiError('One of the images has expired or could not be read');
    }
    zip.addBuffer(buf, `${k++}.png`);
  }
  zip.end();
  await done;
  const path = `ai-train/${randomName()}/${randomName()}.zip`;
  let url;
  try {
    url = await bunnyPut(path, Buffer.concat(chunks), 'application/zip');
  } catch {
    throw new AiError("Couldn't prepare the images. Try again.");
  }
  const input = trainInput(user, m, { trigger, url, steps });
  const id = randomUUID();
  let job;
  try {
    job = await createJob(user, m, input, { purpose: 'train', ref: path, prompt: `Style: ${name}` });
  } catch (e) {
    await bunnyDelete(path);
    throw e;
  }
  const inference = (m.paired ?? [])[0] ?? null;
  await query('INSERT INTO ai_styles (id, user_id, name, trigger_word, trainer_id, inference_id, job_id, images) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
    id,
    user.id,
    name,
    trigger,
    m.id,
    inference,
    job.id,
    files.length,
  ]);
  return { style: view((await query('SELECT * FROM ai_styles WHERE id = ?', [id]))[0]) };
}

export async function deleteStyle(user, id) {
  const [s] = await query('SELECT * FROM ai_styles WHERE id = ? AND user_id = ?', [String(id ?? '').slice(0, 36), user.id]);
  if (!s) throw new AiError('Not found');
  if (s.status === 'TRAINING') throw new AiError('Wait for the training to finish');
  if (s.lora_url && process.env.BUNNY_CDN_URL && s.lora_url.startsWith(process.env.BUNNY_CDN_URL)) {
    await bunnyDelete(s.lora_url.slice(process.env.BUNNY_CDN_URL.replace(/\/+$/, '').length + 1));
  }
  await query('DELETE FROM ai_styles WHERE id = ?', [s.id]);
  return { ok: true };
}

onJobFinished('train', async (job, ok) => {
  await bunnyDelete(job.ref); // the training images
  const [s] = await query('SELECT * FROM ai_styles WHERE job_id = ?', [job.id]);
  if (!s) return;
  if (!ok) {
    await query("UPDATE ai_styles SET status = 'FAILED' WHERE id = ?", [s.id]);
    return;
  }
  const result = typeof job.result === 'string' ? JSON.parse(job.result) : job.result;
  let url = result?.lora;
  // Keep our own copy so the style keeps working (the provider's links don't last forever).
  try {
    const { buf } = await download(url, 1024 * 1024 * 1024);
    url = await bunnyPut(`ai-styles/${randomName()}/${randomName()}.safetensors`, buf, 'application/octet-stream');
  } catch {
    // keep the provider's link
  }
  await query("UPDATE ai_styles SET status = 'READY', lora_url = ? WHERE id = ?", [String(url).slice(0, 600), s.id]);
});
