import { createHmac, randomInt } from 'node:crypto';
import { query } from './db';

/*
 * Email: notifications by email (opt-in, verified address), sign-in-free unsubscribe links, and alerts to
 * the team. Sent through Resend (RESEND_API_KEY, EMAIL_FROM). Without a key nothing is sent and the email
 * settings say email isn't available.
 */

const site = (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const FROM = () => process.env.EMAIL_FROM || 'Candybook <hello@candybook.fun>';
export const emailReady = () => Boolean(process.env.RESEND_API_KEY);

export class EmailError extends Error {}

// Which notifications can be emailed, and which are on until the user changes it.
export const EMAIL_KINDS = {
  sold: { label: 'Your NFT sold', on: true },
  offer: { label: 'A new offer on your NFT', on: true },
  accepted: { label: 'Your offer was accepted', on: true },
  won: { label: 'You won a raffle or an auction', on: true },
  outbid: { label: 'Someone outbid you in an auction', on: true },
  bid: { label: 'A new bid on your auction', on: true },
  mintlive: { label: 'A mint you asked about went live', on: true },
  alert: { label: 'Your price alerts', on: true },
  announce: { label: "Updates from collections you hold", on: true },
  minted: { label: 'Your mint went through', on: false },
};
const DAILY_CAP = 25;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Sends one email. Returns true when Resend took it. */
export async function sendEmail({ to, subject, html, text, headers }) {
  if (!emailReady() || !to) return false;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM(), to: [to], subject: String(subject).slice(0, 200), html, text, headers }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (!res?.ok) {
    console.error('[email] send failed', res?.status, await res?.text?.().catch(() => ''));
    return false;
  }
  return true;
}

/** The Candybook email layout: a title, a line or two, a button, and a footer. */
export function layout({ title, body, url, button = 'Open Candybook', footer = '' }) {
  const link = url ? (url.startsWith('http') ? url : `${site}${url}`) : site;
  const html = `<!doctype html><html><body style="margin:0;background:#FFF6EE;font-family:Arial,Helvetica,sans-serif;color:#3A2140">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FFF6EE;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#FFFFFF;border:3px solid #3A2140;border-radius:22px">
<tr><td style="padding:22px 24px 6px;font-size:22px;font-weight:bold">🍬 candy<span style="color:#E2559A">book</span></td></tr>
<tr><td style="padding:8px 24px 4px;font-size:19px;font-weight:bold;line-height:1.35">${esc(title)}</td></tr>
${body ? `<tr><td style="padding:4px 24px 8px;font-size:15px;line-height:1.5;color:#6B5470">${esc(body)}</td></tr>` : ''}
<tr><td style="padding:12px 24px 24px"><a href="${esc(link)}" style="display:inline-block;background:#FF8FC2;color:#3A2140;border:3px solid #3A2140;border-radius:999px;padding:10px 22px;font-weight:bold;text-decoration:none">${esc(button)}</a></td></tr>
</table>
<p style="max-width:520px;font-size:12px;line-height:1.5;color:#6B5470;margin:14px auto 0">${footer}</p>
</td></tr></table></body></html>`;
  const text = `${title}\n\n${body ? `${body}\n\n` : ''}${link}\n${footer ? `\n${footer.replace(/<[^>]+>/g, '')}` : ''}`;
  return { html, text };
}

// ── unsubscribe links ──

const secret = () => process.env.EMAIL_SECRET || process.env.PRIVY_APP_SECRET || process.env.DB_PASSWORD || 'candybook';
export const unsubToken = (userId) => createHmac('sha256', secret()).update(`unsub:${userId}`).digest('hex').slice(0, 32);
export const unsubUrl = (userId) => `${site}/api/email/unsubscribe?u=${userId}&t=${unsubToken(userId)}`;

export async function unsubscribe(userId, token) {
  const id = Number(userId);
  if (!Number.isInteger(id) || token !== unsubToken(id)) throw new EmailError('That link is not valid');
  await query("UPDATE users SET email_kinds = '' WHERE id = ?", [id]);
}

// ── the user's settings ──

const kindsOf = (u) => (u.email_kinds == null ? Object.keys(EMAIL_KINDS).filter((k) => EMAIL_KINDS[k].on) : u.email_kinds.split(',').filter((k) => EMAIL_KINDS[k]));

export async function emailSettings(user) {
  const [u] = await query('SELECT email, email_verified_at, email_pending, email_kinds FROM users WHERE id = ?', [user.id]);
  return {
    available: emailReady(),
    email: u?.email_verified_at ? u.email : null,
    pending: u?.email_pending ?? null,
    kinds: Object.entries(EMAIL_KINDS).map(([k, v]) => ({ kind: k, label: v.label, on: kindsOf(u ?? {}).includes(k) })),
  };
}

/** Step 1: send a 6-digit code to the address. */
export async function startEmail(user, email) {
  if (!emailReady()) throw new EmailError("Email isn't set up on Candybook yet");
  const e = String(email ?? '').trim().toLowerCase().slice(0, 190);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) throw new EmailError('Enter a valid email address');
  const [u] = await query('SELECT email_code_at FROM users WHERE id = ?', [user.id]);
  if (u?.email_code_at && Date.now() - new Date(u.email_code_at).getTime() < 60_000) throw new EmailError('A code was just sent. Wait a minute before asking for another.');
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await query('UPDATE users SET email_pending = ?, email_code = ?, email_code_at = UTC_TIMESTAMP(), email_tries = 0 WHERE id = ?', [e, code, user.id]);
  const { html, text } = layout({ title: `Your Candybook code: ${code}`, body: 'Enter this code on Candybook to turn on email notifications. It works for 15 minutes. If you didn’t ask for it, ignore this email.', url: '/', button: 'Go to Candybook' });
  if (!(await sendEmail({ to: e, subject: `Your Candybook code: ${code}`, html, text }))) throw new EmailError("Couldn't send the email. Check the address and try again.");
  return emailSettings(user);
}

/** Step 2: the code from the email. */
export async function verifyEmail(user, code) {
  const [u] = await query('SELECT email_pending, email_code, email_code_at, email_tries FROM users WHERE id = ?', [user.id]);
  if (!u?.email_pending || !u.email_code) throw new EmailError('Ask for a code first');
  if (Number(u.email_tries) >= 5) throw new EmailError('Too many wrong codes. Ask for a new one.');
  if (Date.now() - new Date(u.email_code_at).getTime() > 15 * 60_000) throw new EmailError('That code ran out. Ask for a new one.');
  if (String(code ?? '').trim() !== u.email_code) {
    await query('UPDATE users SET email_tries = email_tries + 1 WHERE id = ?', [user.id]);
    throw new EmailError("That code isn't right");
  }
  await query('UPDATE users SET email = email_pending, email_verified_at = UTC_TIMESTAMP(), email_pending = NULL, email_code = NULL, email_tries = 0 WHERE id = ?', [user.id]);
  return emailSettings(user);
}

export async function setEmailKinds(user, kinds) {
  const list = (Array.isArray(kinds) ? kinds : []).filter((k) => EMAIL_KINDS[k]);
  await query('UPDATE users SET email_kinds = ? WHERE id = ?', [list.join(','), user.id]);
  return emailSettings(user);
}

export async function removeEmail(user) {
  await query('UPDATE users SET email = NULL, email_verified_at = NULL, email_pending = NULL, email_code = NULL WHERE id = ?', [user.id]);
  return emailSettings(user);
}

/** Called for every new notification: emails it when the user turned that kind on (up to a daily cap). */
export async function emailNotification(userId, n) {
  if (!emailReady() || !EMAIL_KINDS[n.kind]) return;
  const [u] = await query('SELECT email, email_verified_at, email_kinds FROM users WHERE id = ?', [userId]);
  if (!u?.email || !u.email_verified_at || !kindsOf(u).includes(n.kind)) return;
  // Count today's emails (UTC) in one step, so two at once can't both slip past the cap.
  const r = await query(
    `UPDATE users SET email_count = IF(email_day = UTC_DATE(), email_count + 1, 1), email_day = UTC_DATE()
     WHERE id = ? AND (email_day IS NULL OR email_day <> UTC_DATE() OR email_count < ?)`,
    [userId, DAILY_CAP]
  );
  if (!r?.affectedRows) return;
  const unsub = unsubUrl(userId);
  const { html, text } = layout({
    title: n.title,
    body: n.body,
    url: n.url || '/',
    button: 'See it on Candybook',
    footer: `You get these because you turned on email notifications on Candybook. <a href="${unsub}" style="color:#6B5470">Stop all emails</a> or change them from the bell on the site.`,
  });
  await sendEmail({ to: u.email, subject: n.title, html, text, headers: { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } });
}
