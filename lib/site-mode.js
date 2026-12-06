import { randomBytes } from 'node:crypto';
import { query } from './db';
import { tokenCa } from './config';

/*
 * Site mode: "live" (the full site) or "soon" (everyone sees the coming-soon page). Admins switch it
 * in /admin > Site; it's kept in the settings table. While the site is in coming-soon mode, an admin
 * can preview the full site in their own browser: that browser gets a cookie holding the preview
 * token, and proxy.js lets it through. Making a new token signs every previewing browser out.
 * Without a token address (TOKEN_CA) the site is always in coming-soon mode (nothing works without it).
 */

export const PREVIEW_COOKIE = 'cb_preview';
const TTL_MS = 5_000;
let cache = { at: 0, value: null };

/** { soon, token, forced }: forced = no token address set, so coming soon whatever the setting says. */
export async function siteMode() {
  const forced = !tokenCa;
  if (cache.value && Date.now() - cache.at < TTL_MS) return { ...cache.value, soon: forced || cache.value.soon, forced };
  try {
    const rows = await query("SELECT k, v FROM settings WHERE k IN ('site_mode', 'preview_token')");
    const get = (k) => rows.find((r) => r.k === k)?.v ?? null;
    cache = { at: Date.now(), value: { soon: get('site_mode') === 'soon', token: get('preview_token') } };
  } catch {
    // Database unreachable: keep the last known mode (live if there is none) rather than lock everyone out.
    cache = { at: Date.now(), value: cache.value ?? { soon: false, token: null } };
  }
  return { ...cache.value, soon: forced || cache.value.soon, forced };
}

/** True when this request comes from a browser an admin turned previewing on in. */
export function isPreviewing(token, cookieValue) {
  return Boolean(token && cookieValue && token.length === cookieValue.length && token === cookieValue);
}

async function put(k, v) {
  await query('INSERT INTO settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [k, v]);
}

/** Switch between the full site and the coming-soon page. */
export async function setSiteMode(soon) {
  await put('site_mode', soon ? 'soon' : 'live');
  cache = { at: 0, value: null };
  return siteMode();
}

/** The preview token (made on first use). renew = a new one, which ends every other browser's preview. */
export async function previewToken(renew = false) {
  const { token } = await siteMode();
  if (token && !renew) return token;
  const next = randomBytes(24).toString('hex');
  await put('preview_token', next);
  cache = { at: 0, value: null };
  return next;
}
