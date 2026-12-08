import path from 'node:path';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { AiError } from './errors';

/*
 * Generated files live on the server's disk (never on the public CDN), under AI_DIR
 * (default storage/ai). They're private: the browser gets short-lived signed links
 * (/api/ai/f/<path>?e=<expiry>&s=<signature>) for the signed-in owner only.
 */

export const aiDir = () => path.resolve(/*turbopackIgnore: true*/ process.env.AI_DIR || 'storage/ai');

const LINK_HOURS = 12;
const secret = () =>
  createHash('sha256')
    .update('candybook:ai-files:v1')
    .update(process.env.AI_FILES_SECRET || process.env.PRIVY_APP_SECRET || process.env.SERVER_SIGNER_SECRET_KEY || 'unset')
    .digest();

const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'application/zip': 'zip' };
export const extFor = (type, fallback = 'png') => EXT[String(type || '').split(';')[0].trim().toLowerCase()] ?? fallback;
export const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', zip: 'application/zip' };

/** Absolute path of a stored file, refusing anything outside AI_DIR. */
export function absPath(rel) {
  const clean = String(rel ?? '').replace(/\\/g, '/');
  if (!clean || clean.includes('..') || clean.startsWith('/')) throw new AiError('Not found');
  const p = path.join(aiDir(), clean);
  if (!p.startsWith(aiDir() + path.sep)) throw new AiError('Not found');
  return p;
}

export const userDir = (userId) => `u${Number(userId)}`;

/** Writes bytes under AI_DIR; returns the relative path. */
export async function saveFile(rel, buf) {
  const p = absPath(rel);
  await mkdir(path.dirname(p), { recursive: true });
  await writeFile(p, buf);
  return rel;
}

export async function removeTree(rel) {
  try {
    await rm(absPath(rel), { recursive: true, force: true });
  } catch {
    // already gone
  }
}

export async function fileSize(rel) {
  try {
    return (await stat(absPath(rel))).size;
  } catch {
    return 0;
  }
}

/** A signed link to a file the user owns (the path starts with their folder). */
export function fileUrl(rel, { download = '' } = {}) {
  if (!rel) return null;
  const e = Math.floor(Date.now() / 1000) + LINK_HOURS * 3600;
  const s = createHmac('sha256', secret()).update(`${rel}|${e}`).digest('base64url');
  const q = new URLSearchParams({ e: String(e), s });
  if (download) q.set('dl', download);
  return `/api/ai/f/${rel.split('/').map(encodeURIComponent).join('/')}?${q}`;
}

export function checkFileLink(rel, e, s) {
  if (!(Number(e) * 1000 > Date.now())) return false;
  const want = createHmac('sha256', secret()).update(`${rel}|${Number(e)}`).digest();
  const got = Buffer.from(String(s ?? ''), 'base64url');
  return got.length === want.length && timingSafeEqual(got, want);
}

export const randomName = () => randomBytes(12).toString('hex');

// ── images ──

const MAX_REF_SIDE = 1536;

/**
 * Turns an uploaded reference image into a data URI the provider accepts (resized, JPEG or PNG when it
 * has transparency). Returns { uri, pixels }.
 */
export async function referenceImage(buf) {
  let img;
  try {
    img = sharp(buf, { limitInputPixels: 80_000_000 }).rotate();
    const m = await img.metadata();
    if (!m.width || !m.height) throw new Error('bad');
    const scale = Math.min(1, MAX_REF_SIDE / Math.max(m.width, m.height));
    const w = Math.max(1, Math.round(m.width * scale));
    const h = Math.max(1, Math.round(m.height * scale));
    const resized = img.resize(w, h, { fit: 'fill' });
    const out = m.hasAlpha ? await resized.png().toBuffer() : await resized.jpeg({ quality: 90 }).toBuffer();
    return { uri: `data:${m.hasAlpha ? 'image/png' : 'image/jpeg'};base64,${out.toString('base64')}`, pixels: w * h };
  } catch {
    throw new AiError("One of the images couldn't be read. Use PNG, JPG or WebP.");
  }
}

export async function imageSize(buf) {
  try {
    const m = await sharp(buf).metadata();
    return { width: m.width ?? null, height: m.height ?? null };
  } catch {
    return { width: null, height: null };
  }
}
