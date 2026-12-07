import { query } from './db';
import { bunnyDelete, bunnyPut } from './bunny';

// Featured projects: banners in the home-page carousel (above the collections). Each can have a second image
// for dark mode; without one, the main image shows in both themes. Admins add, order, schedule and hide them in
// /admin > Featured; each banner has its own button. Clicks are counted (roughly: a few per visitor an hour).

export class FeaturedError extends Error {}

const MAX_IMAGE = 5 * 1024 * 1024;
const TTL_MS = 30_000;
// Shared on globalThis: API routes and pages can load separate copies of this module, and an admin's
// change must show on the home page straight away.
const live = (globalThis.__cbFeatured ??= { at: 0, list: null });

const clearCache = () => {
  live.at = 0;
  live.list = null;
};

/** A link the button may open: https://… or a path on this site (never javascript:, data: or //host). */
export function cleanLink(v, what = 'Link') {
  const s = String(v ?? '').trim();
  if (s.startsWith('/') && !s.startsWith('//')) return s.slice(0, 500);
  try {
    const u = new URL(s);
    if (u.protocol === 'https:') return u.toString().slice(0, 500);
  } catch {
    // fall through
  }
  throw new FeaturedError(`${what} must start with https:// or /`);
}

const external = (link) => /^https:\/\//.test(link);

function view(r) {
  return {
    id: r.id,
    title: r.title,
    body: r.body || '',
    image: r.image_url,
    imageDark: r.image_dark_url || '', // empty: the main image shows in dark mode too
    link: r.link_url,
    external: external(r.link_url),
    button: r.button_label || 'Learn more',
    showText: Boolean(r.show_text),
  };
}

/** The banners showing now, in order (cached 30 s). Never throws: the home page must load without them. */
export async function liveFeatured() {
  if (live.list && Date.now() - live.at < TTL_MS) return live.list;
  try {
    const rows = await query(
      `SELECT * FROM featured_banners
        WHERE active = 1 AND (starts_at IS NULL OR starts_at <= UTC_TIMESTAMP()) AND (ends_at IS NULL OR ends_at > UTC_TIMESTAMP())
        ORDER BY sort, id LIMIT 12`
    );
    live.list = rows.map(view);
  } catch {
    live.list = []; // table not migrated yet, or the DB is down
  }
  live.at = Date.now();
  return live.list;
}

function state(r) {
  const now = Date.now();
  if (!r.active) return 'hidden';
  if (r.starts_at && new Date(r.starts_at).getTime() > now) return 'scheduled';
  if (r.ends_at && new Date(r.ends_at).getTime() <= now) return 'ended';
  return 'live';
}

/** Every banner, for the admin list. */
export async function adminFeatured() {
  const rows = await query('SELECT * FROM featured_banners ORDER BY sort, id');
  return rows.map((r) => ({
    ...view(r),
    active: Boolean(r.active),
    sort: r.sort,
    startsAt: r.starts_at,
    endsAt: r.ends_at,
    clicks: r.clicks,
    state: state(r),
    createdAt: r.created_at,
  }));
}

const when = (v, what) => {
  if (v === null || v === undefined || v === '') return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new FeaturedError(`${what} isn't a valid date`);
  return d;
};

/** Adds (no id) or updates a banner. Returns the admin list. */
export async function saveFeatured(input, id = null) {
  const title = String(input.title ?? '').trim();
  if (title.length < 2 || title.length > 80) throw new FeaturedError('The title must be 2 to 80 characters');
  const body = String(input.body ?? '').trim();
  if (body.length > 200) throw new FeaturedError('The line under the title can be at most 200 characters');
  const image = cleanLink(input.image, 'The image');
  const imageDark = String(input.imageDark ?? '').trim() ? cleanLink(input.imageDark, 'The dark mode image') : null;
  const link = cleanLink(input.link, 'The button link');
  const button = String(input.button ?? '').trim() || 'Learn more';
  if (button.length > 30) throw new FeaturedError('The button text can be at most 30 characters');
  const startsAt = when(input.startsAt, 'The start');
  const endsAt = when(input.endsAt, 'The end');
  if (startsAt && endsAt && endsAt <= startsAt) throw new FeaturedError('The end must be after the start');
  const values = [title, body || null, image, imageDark, link, button, input.showText === false ? 0 : 1, input.active === false ? 0 : 1, startsAt, endsAt];

  if (id) {
    const [old] = await query('SELECT image_url, image_dark_url FROM featured_banners WHERE id = ?', [Number(id)]);
    if (!old) throw new FeaturedError('That banner no longer exists');
    await query(
      'UPDATE featured_banners SET title = ?, body = ?, image_url = ?, image_dark_url = ?, link_url = ?, button_label = ?, show_text = ?, active = ?, starts_at = ?, ends_at = ? WHERE id = ?',
      [...values, Number(id)]
    );
    if (old.image_url !== image) await dropImage(old.image_url);
    if (old.image_dark_url && old.image_dark_url !== imageDark) await dropImage(old.image_dark_url);
  } else {
    const [{ n }] = await query('SELECT COUNT(*) AS n FROM featured_banners');
    if (n >= 50) throw new FeaturedError('You have 50 banners. Delete old ones first.');
    const [{ next }] = await query('SELECT COALESCE(MAX(sort), 0) + 10 AS next FROM featured_banners');
    await query(
      'INSERT INTO featured_banners (title, body, image_url, image_dark_url, link_url, button_label, show_text, active, starts_at, ends_at, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [...values, next]
    );
  }
  clearCache();
  return adminFeatured();
}

/** Shows or hides a banner without editing it. */
export async function setFeaturedActive(id, active) {
  await query('UPDATE featured_banners SET active = ? WHERE id = ?', [active ? 1 : 0, Number(id)]);
  clearCache();
  return adminFeatured();
}

/** Moves a banner one place up (-1) or down (+1). */
export async function moveFeatured(id, dir) {
  const rows = await query('SELECT id FROM featured_banners ORDER BY sort, id');
  const ids = rows.map((r) => r.id);
  const i = ids.indexOf(Number(id));
  const j = i + (dir < 0 ? -1 : 1);
  if (i < 0) throw new FeaturedError('That banner no longer exists');
  if (j >= 0 && j < ids.length) [ids[i], ids[j]] = [ids[j], ids[i]];
  // rewrite the order as 10, 20, 30… so it stays clean
  for (let k = 0; k < ids.length; k++) await query('UPDATE featured_banners SET sort = ? WHERE id = ?', [(k + 1) * 10, ids[k]]);
  clearCache();
  return adminFeatured();
}

export async function deleteFeatured(id) {
  const [row] = await query('SELECT image_url, image_dark_url FROM featured_banners WHERE id = ?', [Number(id)]);
  if (!row) throw new FeaturedError('That banner no longer exists');
  await query('DELETE FROM featured_banners WHERE id = ?', [Number(id)]);
  await dropImage(row.image_url);
  if (row.image_dark_url) await dropImage(row.image_dark_url);
  clearCache();
  return adminFeatured();
}

/** Deletes a banner image we uploaded (only ours, under featured/ on the CDN). */
async function dropImage(url) {
  const cdn = (process.env.BUNNY_CDN_URL || '').replace(/\/+$/, '');
  if (!cdn || !url || !url.startsWith(`${cdn}/featured/`)) return;
  const [{ n }] = await query('SELECT COUNT(*) AS n FROM featured_banners WHERE image_url = ? OR image_dark_url = ?', [url, url]);
  if (!n) await bunnyDelete(url.slice(cdn.length + 1));
}

const SIGS = [
  ['png', 'image/png', (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47],
  ['jpg', 'image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['gif', 'image/gif', (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46],
  ['webp', 'image/webp', (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50],
];

/** Stores an uploaded banner image on the CDN and returns its URL. PNG, JPG, WebP or GIF up to 5 MB. */
export async function uploadFeaturedImage(request) {
  const size = Number(request.headers.get('content-length') || 0);
  if (size > MAX_IMAGE) throw new FeaturedError('The image must be 5 MB or less');
  const buf = Buffer.from(await request.arrayBuffer());
  if (!buf.length) throw new FeaturedError('No image received');
  if (buf.length > MAX_IMAGE) throw new FeaturedError('The image must be 5 MB or less');
  const sig = SIGS.find(([, , test]) => test(buf));
  if (!sig) throw new FeaturedError('Use a PNG, JPG, WebP or GIF image');
  const [ext, mime] = sig;
  const name = `featured/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  try {
    return await bunnyPut(name, buf, mime);
  } catch (e) {
    console.error('[featured] upload', e);
    throw new FeaturedError("The image couldn't be uploaded. Check the Bunny storage settings, or paste an image link instead.");
  }
}

/** Counts a button click. */
export async function countClick(id) {
  await query('UPDATE featured_banners SET clicks = clicks + 1 WHERE id = ? AND active = 1', [Number(id) || 0]);
}
