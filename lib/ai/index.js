import { readdir } from 'node:fs/promises';
import sharp from 'sharp';
import { getSettings } from '../settings';
import { AiError } from './errors';
import { enabledModels, getModel } from './catalog';
import { account } from './credits';
import { KEEP_DAYS, aiTick, cleanInput, createJob, getJob, jobView, onJobFinished, quoteRun } from './jobs';
import { aiDir, fileUrl, randomName, removeTree, saveFile, userDir } from './files';
import { unitLabel } from './pricing';
import { providerConfigured } from './fal';
import { styleForRun } from './styles';
import { resumeProjects } from './projects';

/* The AI generator's entry points for routes: the studio, single runs, uploads and the worker. */

export async function studio(user) {
  const s = await getSettings();
  const models = await enabledModels();
  return {
    available: providerConfigured(),
    minTopupUsd: s.aiMinTopupUsd,
    account: await account(user.id),
    models: models.map((m) => ({
      id: m.id,
      name: m.name,
      category: m.category,
      description: m.description,
      thumbnail: m.thumbnail,
      price: unitLabel(m, s.aiMultiplier),
      fields: m.fields.filter((f) => f.type !== 'system' && f.type !== 'loras'),
      takesImages: m.takesImages,
      transparent: m.transparent,
      takesLoras: m.takesLoras,
    })),
  };
}

async function prepareRun(user, body) {
  const model = await getModel(body?.model);
  if (!model) throw new AiError('Pick a model');
  const input = cleanInput(user, model, body?.input);
  const style = await styleForRun(user, body?.style, model);
  return { model, input, style };
}

/** The price of a run before it starts. */
export async function quote(user, body) {
  const { model, input } = await prepareRun(user, body);
  const { charge } = await quoteRun(model, input);
  const acct = await account(user.id);
  return { total: charge, balance: acct.balance, enough: acct.balance >= charge };
}

export async function generateOne(user, body) {
  const { model, input, style } = await prepareRun(user, body);
  const { id } = await createJob(user, model, input, { purpose: 'free', style });
  return { job: jobView(await getJob(id)), account: await account(user.id) };
}

/** A reference / training image: checked, re-encoded, kept 30 days. Returns { file, url }. */
export async function saveUpload(user, buf) {
  let out;
  let ext = 'png';
  try {
    const img = sharp(buf, { limitInputPixels: 80_000_000 }).rotate();
    const m = await img.metadata();
    if (!m.width || !m.height) throw new Error('bad');
    const resized = img.resize(4096, 4096, { fit: 'inside', withoutEnlargement: true });
    if (m.hasAlpha) out = await resized.png().toBuffer();
    else {
      out = await resized.jpeg({ quality: 92 }).toBuffer();
      ext = 'jpg';
    }
  } catch {
    throw new AiError("That file isn't an image we can read. Use PNG, JPG or WebP.");
  }
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rel = `${userDir(user.id)}/up/${day}/${randomName()}.${ext}`;
  await saveFile(rel, out);
  return { file: rel, url: fileUrl(rel) };
}

// Uploads are kept in dated folders; old ones are removed with the other expired files.
onJobFinished('__uploads', async () => {
  const cutoff = Number(new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10).replace(/-/g, ''));
  let users = [];
  try {
    users = await readdir(aiDir());
  } catch {
    return;
  }
  for (const u of users.filter((x) => /^u\d+$/.test(x))) {
    let days = [];
    try {
      days = await readdir(`${aiDir()}/${u}/up`);
    } catch {
      continue;
    }
    for (const d of days) if (/^\d{8}$/.test(d) && Number(d) < cutoff) await removeTree(`${u}/up/${d}`);
  }
});

export function ensureAiWorker() {
  if (globalThis.__cbAiWorker) return;
  globalThis.__cbAiTick = aiTick;
  globalThis.__cbAiWorker = setInterval(() => aiTick(), 4_000);
  setTimeout(() => {
    resumeProjects().catch((e) => console.error('[ai] resume', e?.message ?? e));
    aiTick();
  }, 10_000);
  setInterval(() => resumeProjects().catch(() => undefined), 60_000);
}
