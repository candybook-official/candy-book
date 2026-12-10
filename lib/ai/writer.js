import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { query } from '../db';
import { getSettings } from '../settings';
import { AiError } from './errors';
import { account, debit, refund } from './credits';
import { MICRO, chargeFor, usdText } from './pricing';
import { ProviderError, providerConfigured, runNow } from './fal';
import { checkPrompt } from './jobs';
import { absPath, userDir } from './files';

/*
 * The AI writer: a language model that fills in the generator's text for you: collection names,
 * symbols and descriptions, trait layers and their prompts, prompt templates and option lists,
 * better prompts, and (looking at the pictures) each NFT's name, description and traits.
 *
 * It's billed by the words it reads and writes, which aren't known until it answers, so each use
 * holds the most it can cost (admin setting, $0.05 by default) and gives back whatever isn't used.
 */

const MIN_CHARGE = 100; // $0.0001
const NAME_BYTES = 32;
const VISION_SIDE = 768;
export const META_BATCH = 6; // NFTs the writer looks at per use when filling in metadata

const SYSTEM = [
  'You write the text for NFT collections on Candybook, a Solana NFT launchpad.',
  'Keep everything safe for everyone: no nudity, gore, hate, real people, celebrities, brands, logos or trademarked characters.',
  'Be specific and vivid, never generic. Plain words, no hashtags, no emojis unless asked.',
  'Answer with JSON only, exactly in the shape asked for, with no other text.',
].join(' ');

// ── helpers ──

const str = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const bytesFit = (s, max) => {
  let out = String(s ?? '').trim();
  while (Buffer.byteLength(out, 'utf8') > max && out.length) out = out.slice(0, -1);
  return out.trim();
};
const weight = (w) => {
  const n = Number(w);
  return Number.isFinite(n) && n > 0 ? Math.min(100, Math.round(n * 100) / 100) : 1;
};
const safe = (text) => {
  try {
    checkPrompt(text);
    return true;
  } catch {
    return false;
  }
};
export const cleanSymbol = (v) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
export const fitName = (v) => bytesFit(str(v, 64), NAME_BYTES);

/** The JSON in a model's answer (it sometimes wraps it in a code block or adds a line). */
export function parseJson(text) {
  const t = String(text ?? '').replace(/```(?:json)?/gi, '').trim();
  const starts = [t.indexOf('{'), t.indexOf('[')].filter((i) => i >= 0);
  if (!starts.length) return null;
  const from = Math.min(...starts);
  const close = t[from] === '{' ? '}' : ']';
  for (let end = t.lastIndexOf(close); end > from; end = t.lastIndexOf(close, end - 1)) {
    try {
      return JSON.parse(t.slice(from, end + 1));
    } catch {
      // try a shorter slice
    }
  }
  return null;
}

/** One of the user's images, small, as a data URI the model can look at. */
async function visionImage(user, rel) {
  const r = String(rel ?? '');
  if (!r.startsWith(`${userDir(user.id)}/`) || r.includes('..')) throw new AiError("One of the images isn't yours or has expired");
  let buf;
  try {
    buf = await readFile(absPath(r));
  } catch {
    throw new AiError('One of the images has expired');
  }
  const out = await sharp(buf, { limitInputPixels: 80_000_000 })
    .rotate()
    .resize(VISION_SIDE, VISION_SIDE, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 80 })
    .toBuffer()
    .catch(() => {
      throw new AiError("One of the images couldn't be read");
    });
  return `data:image/jpeg;base64,${out.toString('base64')}`;
}

// ── the model call and its charge ──

/** The most one use of the writer can cost (USD micro). */
export async function writerMax() {
  const s = await getSettings();
  return Math.max(1000, Math.round(Number(s.aiWriterMaxUsd || 0.05) * MICRO));
}

/** Price info for the screens: { max, label }. */
export async function writerPrice() {
  const max = await writerMax();
  return { max, label: `up to ${usdText(max)}` };
}

async function ask(user, { prompt, images = [], maxTokens = 1800, temperature = 0.8, note = 'AI writer' }) {
  if (!providerConfigured()) throw new AiError('The AI generator is not set up yet');
  const s = await getSettings();
  const hold = await writerMax();
  const id = randomUUID();
  await debit(user.id, hold, { jobId: id, note });
  let used = hold;
  try {
    const input = { model: s.aiWriterModel || 'google/gemini-2.5-flash', prompt, system_prompt: SYSTEM, max_tokens: maxTokens, temperature };
    let d;
    try {
      if (images.length) d = await runNow('openrouter/router/vision', { ...input, image_urls: images });
      else d = await runNow('openrouter/router', input);
    } catch (e) {
      if (e instanceof ProviderError || e?.name === 'TimeoutError') throw new AiError("The AI writer isn't answering right now. Try again in a moment.");
      throw e;
    }
    if (d?.error) throw new AiError("The AI writer couldn't answer that. Try again or reword it.");
    const cost = Number(d?.usage?.cost);
    if (Number.isFinite(cost) && cost >= 0) used = Math.min(hold, Math.max(MIN_CHARGE, chargeFor(Math.ceil(cost * MICRO), s.aiMultiplier)));
    const json = parseJson(d?.output);
    if (json == null) throw new AiError("The AI writer's answer didn't come through. Try again.");
    return json;
  } catch (e) {
    used = 0;
    throw e;
  } finally {
    if (hold - used > 0) await refund(user.id, id, hold - used, used ? 'AI writer: unused part returned' : 'AI writer failed: credits returned').catch(() => undefined);
  }
}

// ── context from a generator collection ──

export async function projectContext(user, projectId) {
  if (!projectId) return null;
  const [p] = await query('SELECT * FROM ai_projects WHERE id = ? AND user_id = ?', [String(projectId).slice(0, 36), user.id]);
  if (!p) throw new AiError('Collection not found (it may have expired)');
  const config = typeof p.config === 'object' ? p.config : JSON.parse(p.config || '{}');
  const lines = [`Collection name: ${p.name}`];
  if (p.description) lines.push(`Description: ${p.description}`);
  if (config.stylePrompt) lines.push(`Look: ${config.stylePrompt}`);
  if (config.look) lines.push(`Look: ${config.look}`);
  if (config.template) lines.push(`Prompt template: ${config.template}`);
  for (const l of config.layers ?? []) lines.push(`Trait layer "${l.name}": ${l.options.map((o) => o.name).filter(Boolean).slice(0, 15).join(', ')}`);
  for (const sl of config.slots ?? []) lines.push(`Trait "${sl.trait}": ${sl.options.map((o) => o.value).slice(0, 15).join(', ')}`);
  // A few of its pictures: made NFTs first, then the user's own reference images.
  const rows = await query('SELECT file FROM ai_project_items WHERE project_id = ? AND file IS NOT NULL ORDER BY idx LIMIT 4', [p.id]);
  let files = rows.map((r) => r.file);
  if (!files.length) files = (config.refs ?? []).slice(0, 4);
  return { project: p, config, text: lines.join('\n').slice(0, 4000), files };
}

// ── what it can write ──

function cleanLayers(raw) {
  const layers = (Array.isArray(raw) ? raw : []).slice(0, 12).map((l, i) => {
    const kind = i === 0 || l?.kind === 'background' ? (l?.kind === 'overlay' ? 'overlay' : 'background') : 'overlay';
    const b = l?.box ?? {};
    const c = (v, d) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(0, Math.min(1, n > 1 ? n / 100 : n)) : d;
    };
    const box = kind === 'background' ? { x: 0, y: 0, w: 1, h: 1 } : { x: c(b.x, 0.1), y: c(b.y, 0.1), w: c(b.w, 0.8), h: c(b.h, 0.8) };
    box.w = Math.max(0.05, Math.min(box.w, 1 - box.x));
    box.h = Math.max(0.05, Math.min(box.h, 1 - box.y));
    return { name: str(l?.name, 40) || `Layer ${i + 1}`, kind, box, options: cleanLayerOptions(l?.options) };
  });
  const seen = new Set();
  return layers.filter((l) => {
    const k = l.name.toLowerCase();
    if (seen.has(k) || !l.options.length) return false;
    seen.add(k);
    return true;
  });
}

function cleanLayerOptions(raw) {
  const seen = new Set();
  return (Array.isArray(raw) ? raw : [])
    .map((o) => ({ name: str(o?.name, 40), prompt: str(o?.prompt, 1000), weight: weight(o?.weight) }))
    .filter((o) => {
      const k = o.name.toLowerCase();
      if (!o.name || !o.prompt || seen.has(k) || !safe(o.prompt)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 60);
}

function cleanSlotOptions(raw) {
  const seen = new Set();
  return (Array.isArray(raw) ? raw : [])
    .map((o) => (typeof o === 'string' ? { value: str(o, 200), weight: 1 } : { value: str(o?.value, 200), weight: weight(o?.weight) }))
    .filter((o) => {
      const k = o.value.toLowerCase();
      if (!o.value || seen.has(k) || !safe(o.value)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 60);
}

function cleanTemplate(rawTemplate, rawSlots) {
  let template = str(rawTemplate, 1500);
  const slots = [];
  const keys = new Set();
  for (const s of Array.isArray(rawSlots) ? rawSlots : []) {
    const key = str(s?.key, 24).toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (!key || keys.has(key) || slots.length >= 10) continue;
    const options = cleanSlotOptions(s?.options);
    if (!options.length) continue;
    keys.add(key);
    slots.push({ key, trait: str(s?.trait, 40) || key.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()), options });
  }
  // Placeholders with no list are taken out; lists the template doesn't use are dropped.
  template = template.replace(/\{([a-z0-9_]+)\}/gi, (m, k) => (keys.has(k.toLowerCase()) ? `{${k.toLowerCase()}}` : '')).replace(/\s+,/g, ',').replace(/\s{2,}/g, ' ').trim();
  const used = new Set([...template.matchAll(/\{([a-z0-9_]+)\}/g)].map((m) => m[1]));
  if (!template || !safe(template)) throw new AiError("The AI writer's answer didn't come through. Try again.");
  return { template, slots: slots.filter((s) => used.has(s.key)) };
}

const hintLine = (hint) => {
  const h = str(hint, 600);
  if (h) checkPrompt(h);
  return h ? `What the creator wants: ${h}` : '';
};

/**
 * One use of the writer. Body: { kind, ... }:
 *   collection { projectId?, name?, description?, hint? }        → { name, symbol, description }
 *   traits     { projectId?, hint?, look?, count? }               → { look, layers[] }
 *   variations { projectId?, hint?, files?[] }                     → { template, slots[] }
 *   options    { projectId?, target: layer | slot, name, existing[], count?, hint? } → { options[] }
 *   prompt     { projectId?, purpose: image | cover | banner | hidden, text?, hint? } → { prompt }
 *   analyze    { files[], hint? }                                  → { name, symbol, description, look, template, slots[] }
 *   item       { projectId, idx }                                  → { name, description, attributes[] }
 */
export async function write(user, body) {
  const kind = String(body?.kind ?? '');
  const ctx = await projectContext(user, body?.projectId);
  const context = ctx ? `About the collection:\n${ctx.text}` : '';
  const hint = hintLine(body?.hint);

  if (kind === 'collection') {
    const name = str(body?.name, 32) || ctx?.project.name || '';
    const desc = str(body?.description, 1000);
    const images = await Promise.all((ctx?.files ?? []).slice(0, 4).map((f) => visionImage(user, f)));
    const out = await ask(user, {
      images,
      note: 'AI writer: collection details',
      prompt: [
        'Write the public details for this NFT collection.',
        context,
        name && `Name so far: ${name} (keep it unless the creator asks for a new one).`,
        desc && `Description so far: ${desc}`,
        hint,
        images.length ? 'The images are NFTs from the collection.' : '',
        'Return {"name": "at most 32 characters", "symbol": "3 to 6 capital letters or digits", "description": "2 to 4 sentences, at most 600 characters, about the art and the world of the collection"}.',
      ]
        .filter(Boolean)
        .join('\n'),
    });
    return {
      name: bytesFit(str(out?.name, 64), 32) || name,
      symbol: cleanSymbol(out?.symbol),
      description: str(out?.description, 1000),
    };
  }

  if (kind === 'traits') {
    const count = Math.max(3, Math.min(12, Math.round(Number(body?.count) || 6)));
    const out = await ask(user, {
      maxTokens: 4000,
      note: 'AI writer: trait layers',
      prompt: [
        'Plan the trait layers for a generative NFT collection. An image model draws each trait as its own picture and we stack the layers into every NFT, first layer at the back.',
        context,
        hint,
        str(body?.look, 600) && `Look: ${str(body.look, 600)}`,
        `Make 3 to 6 layers. The first is a "background" layer that fills the whole picture; the rest are "overlay" layers (drawn alone on a transparent background) such as body, eyes, outfit, headwear, accessory. Give each layer about ${count} options.`,
        'Each option: a short trait name (1 to 3 words) and a prompt that draws only that one item, front view, centered, in the shared look. Weight: how common it is (10 common, 5 uncommon, 2 rare, 0.5 legendary).',
        'For each overlay layer give "box": where it sits on the square picture as fractions (x, y, w, h from 0 to 1), so a hat sits on top of the head and eyes sit on the face.',
        'Return {"look": "the shared art style added to every prompt, at most 200 characters", "layers": [{"name": "...", "kind": "background or overlay", "box": {"x":0,"y":0,"w":1,"h":1}, "options": [{"name": "...", "prompt": "...", "weight": 10}]}]}.',
      ]
        .filter(Boolean)
        .join('\n'),
    });
    const layers = cleanLayers(out?.layers);
    if (!layers.length) throw new AiError("The AI writer's answer didn't come through. Try again.");
    return { look: str(out?.look, 600), layers };
  }

  if (kind === 'variations' || kind === 'analyze') {
    const files = (Array.isArray(body?.files) ? body.files : []).map(String).slice(0, 8);
    if (kind === 'analyze' && !files.length) throw new AiError('Add some of your images first');
    const images = await Promise.all(files.map((f) => visionImage(user, f)));
    const edit = kind === 'analyze';
    const out = await ask(user, {
      images,
      maxTokens: 4000,
      note: edit ? 'AI writer: read your images' : 'AI writer: prompt template',
      prompt: [
        edit
          ? 'These are the creator\'s own images. We will make a whole NFT collection from them: for every NFT an image-editing model gets ONE of these images and a prompt saying what to change, so every NFT keeps the same character and art style with new traits.'
          : 'Write a prompt template for a generative NFT collection. Every NFT is one image made from the template with one option picked from each list.',
        context,
        hint,
        edit
          ? 'Describe what the images show and their shared art style. Then write a template that is an edit instruction, like "the same character, wearing {outfit}, holding {item}, {background} background, same art style", where each {slot} changes per NFT.'
          : 'The template is a full image prompt with {slots} for the parts that change, like "a cute {creature} wearing {outfit}, {background} background, chunky cartoon, thick outlines".',
        'Use 3 to 5 slots, each with 8 to 15 options (short phrases). Weight: how common it is (10 common, 5 uncommon, 2 rare, 0.5 legendary).',
        `Return {${edit ? '"name": "a collection name, at most 32 characters", "symbol": "3 to 6 capital letters or digits", "description": "2 to 4 sentences", "look": "the shared art style in a few words", ' : ''}"template": "...", "slots": [{"key": "lowercase_word", "trait": "Trait name", "options": [{"value": "...", "weight": 10}]}]}.`,
      ]
        .filter(Boolean)
        .join('\n'),
    });
    const t = cleanTemplate(out?.template, out?.slots);
    if (!edit) return t;
    return {
      name: bytesFit(str(out?.name, 64), 32),
      symbol: cleanSymbol(out?.symbol),
      description: str(out?.description, 1000),
      look: str(out?.look, 300),
      ...t,
    };
  }

  if (kind === 'options') {
    const target = body?.target === 'layer' ? 'layer' : 'slot';
    const name = str(body?.name, 40) || 'Trait';
    const existing = (Array.isArray(body?.existing) ? body.existing : []).map((x) => str(x, 200)).filter(Boolean).slice(0, 60);
    const count = Math.max(1, Math.min(20, Math.round(Number(body?.count) || 6)));
    const out = await ask(user, {
      note: 'AI writer: more options',
      prompt: [
        `Suggest ${count} new options for the "${name}" trait of an NFT collection.`,
        context,
        hint,
        existing.length ? `It already has: ${existing.join('; ')}. Don't repeat these; add variety.` : '',
        target === 'layer'
          ? 'Each option: a short trait name (1 to 3 words) and a prompt that draws only that one item alone, front view, centered. Weight: 10 common, 5 uncommon, 2 rare, 0.5 legendary. Return {"options": [{"name": "...", "prompt": "...", "weight": 10}]}.'
          : 'Each option: a short phrase that fits into the prompt template. Weight: 10 common, 5 uncommon, 2 rare, 0.5 legendary. Return {"options": [{"value": "...", "weight": 10}]}.',
      ]
        .filter(Boolean)
        .join('\n'),
    });
    const have = new Set(existing.map((x) => x.toLowerCase()));
    const options =
      target === 'layer'
        ? cleanLayerOptions(out?.options).filter((o) => !have.has(o.name.toLowerCase()))
        : cleanSlotOptions(out?.options).filter((o) => !have.has(o.value.toLowerCase()));
    if (!options.length) throw new AiError("The AI writer didn't come up with anything new. Try again.");
    return { options: options.slice(0, count) };
  }

  if (kind === 'prompt') {
    const purpose = ['image', 'cover', 'banner', 'hidden'].includes(body?.purpose) ? body.purpose : 'image';
    const text = str(body?.text, 2000);
    if (text) checkPrompt(text);
    const goal = {
      image: 'an image prompt',
      cover: 'a prompt for the collection cover image (square, shows what the collection is about)',
      banner: 'a prompt for a wide banner for the collection page (a scene with the characters, no text)',
      hidden: 'a prompt for the mystery image buyers see before the reveal (a teaser, no text)',
    }[purpose];
    const out = await ask(user, {
      temperature: 0.7,
      note: 'AI writer: prompt',
      prompt: [
        `Write ${goal} for an AI image model.`,
        context,
        hint,
        text ? `Make this prompt better and more detailed, keeping what it asks for: ${text}` : '',
        'Describe the subject, composition, colors, lighting and art style in one paragraph, at most 600 characters. No text or letters in the image.',
        'Return {"prompt": "..."}.',
      ]
        .filter(Boolean)
        .join('\n'),
    });
    const prompt = str(out?.prompt, 2000);
    if (!prompt || !safe(prompt)) throw new AiError("The AI writer's answer didn't come through. Try again.");
    return { prompt };
  }

  if (kind === 'item') {
    if (!ctx) throw new AiError('Collection not found');
    const [it] = await query('SELECT idx, file, attributes FROM ai_project_items WHERE project_id = ? AND idx = ?', [ctx.project.id, Number(body?.idx)]);
    if (!it?.file) throw new AiError('That NFT has no image yet');
    const schema = await traitSchema(ctx.project.id);
    const [got] = await describe(user, ctx, [it], { names: true, descriptions: true, traits: true }, schema, 'AI writer: one NFT');
    return got ? { name: got.name, description: got.description, attributes: got.attributes } : { name: '', description: '', attributes: [] };
  }

  throw new AiError('Bad request');
}

// ── NFT metadata (looking at the pictures) ──

/** Trait types and values already used in a collection, so new ones match. */
export async function traitSchema(projectId) {
  const rows = await query('SELECT attributes FROM ai_project_items WHERE project_id = ? AND attributes IS NOT NULL LIMIT 3000', [projectId]);
  const map = new Map();
  for (const r of rows) {
    const list = typeof r.attributes === 'string' ? JSON.parse(r.attributes || '[]') : r.attributes ?? [];
    for (const a of list) {
      if (!a?.trait_type) continue;
      if (!map.has(a.trait_type)) map.set(a.trait_type, new Set());
      const vals = map.get(a.trait_type);
      if (vals.size < 30) vals.add(String(a.value));
    }
  }
  return map;
}

/**
 * Names, descriptions and traits for a few NFTs (one writer use). `items`: [{ idx, file, attributes }].
 * `want`: { names, descriptions, traits }. Returns [{ idx, name?, description?, attributes? }].
 * New trait types and values are added to `schema` so the next batch matches them.
 */
export async function describe(user, ctx, items, want, schema, note = 'AI writer: NFT metadata') {
  const images = [];
  for (const it of items) images.push(await visionImage(user, it.file));
  const known = [...schema.entries()].map(([t, v]) => `${t}: ${[...v].join(', ')}`).join('\n');
  const fields = [want.names && '"name": "a unique name for this NFT, at most 28 characters, no number sign"', want.descriptions && '"description": "1 or 2 sentences about this NFT, at most 300 characters"', want.traits && '"attributes": [{"trait_type": "...", "value": "..."}] (4 to 8 traits you can see: background, body, eyes, outfit, accessory, mood...)'].filter(Boolean);
  const out = await ask(user, {
    images,
    maxTokens: 600 * items.length + 300,
    temperature: 0.6,
    note,
    prompt: [
      `Here ${items.length === 1 ? 'is 1 NFT' : `are ${items.length} NFTs`} from one collection, in order.`,
      ctx.text,
      want.traits && known ? `Traits already used in this collection (reuse these trait types and values where they fit, so the collection stays consistent):\n${known}` : '',
      want.traits ? 'Trait types: 1 to 3 words, Title Case. Values: 1 to 4 words.' : '',
      `Return {"items": [one object per image, in the same order, with ${fields.join(', ')}]}.`,
    ]
      .filter(Boolean)
      .join('\n'),
  });
  const list = Array.isArray(out?.items) ? out.items : Array.isArray(out) ? out : [];
  return items.map((it, i) => {
    const o = list[i] ?? {};
    const r = { idx: Number(it.idx) };
    if (want.names) {
      const n = str(o.name, 64).replace(/#/g, '').trim();
      if (n && safe(n)) r.name = n;
    }
    if (want.descriptions) {
      const d = str(o.description, 1000);
      if (d && safe(d)) r.description = d;
    }
    if (want.traits && Array.isArray(o.attributes)) {
      const seen = new Set();
      r.attributes = o.attributes
        .map((a) => ({ trait_type: str(a?.trait_type, 64), value: str(a?.value, 64) }))
        .filter((a) => {
          const k = a.trait_type.toLowerCase();
          if (!a.trait_type || !a.value || seen.has(k) || !safe(`${a.trait_type} ${a.value}`)) return false;
          seen.add(k);
          return true;
        })
        .slice(0, 20);
      for (const a of r.attributes) {
        if (!schema.has(a.trait_type)) schema.set(a.trait_type, new Set());
        const vals = schema.get(a.trait_type);
        if (vals.size < 30) vals.add(a.value);
      }
    }
    return r;
  });
}

/** Writer info for the studio: what one use can cost and the user's balance. */
export async function writerInfo(user) {
  const [price, acct] = await Promise.all([writerPrice(), account(user.id)]);
  return { ...price, balance: acct.balance };
}

