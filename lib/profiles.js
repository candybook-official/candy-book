import { query } from './db';
import { fetchTweet, fetchXUser, newCode, tweetIdFrom } from './verify-x';
import { loadPhases, publicView } from './collections';
import { isWalletAddress } from './solana';
import { txLog } from './tx-log';

/*
 * Verified profiles. A user links their X account the same way creators verify a collection:
 * we give them a one-time code, they post it from that X account and paste the post's link,
 * and we read the post through twitterapi.io. Then their @handle shows as the creator of their
 * collections, and /u/<wallet> shows their profile with every collection they launched.
 */

export class ProfileError extends Error {}

const CODE_TTL_MS = 24 * 60 * 60_000;
const SYNC_MS = 6 * 60 * 60_000; // refresh the X picture, name and counts this often

// X serves a tiny "_normal" picture by default; ask for the 400px one.
const bigAvatar = (url) => (typeof url === 'string' && /^https:\/\//.test(url) ? url.replace(/_normal(\.[a-z]+)$/i, '_400x400$1').slice(0, 500) : null);
const count = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.min(Math.round(Number(v)), 4_000_000_000) : null);

/** Saves the X account's picture, name and follower counts (from `x`, or fetched now). */
async function syncX(userId, handle, x) {
  const info = x?.profilePicture !== undefined || x?.followers !== undefined ? x : await fetchXUser(handle);
  if (!info) return;
  await query('UPDATE users SET x_name = COALESCE(?, x_name), x_avatar = ?, x_followers = ?, x_following = ?, x_synced_at = UTC_TIMESTAMP() WHERE id = ? AND x_handle = ?', [
    String(info.name ?? '').trim().slice(0, 64) || null,
    bigAvatar(info.profilePicture),
    count(info.followers),
    count(info.following),
    userId,
    handle,
  ]);
}

/** Refreshes stale X details in the background (the page shows the saved ones meanwhile). */
const refreshing = new Set();
function refreshIfStale(u) {
  if (!u?.x_handle || refreshing.has(u.id)) return;
  if (u.x_synced_at && Date.now() - new Date(u.x_synced_at).getTime() < SYNC_MS) return;
  refreshing.add(u.id);
  syncX(u.id, u.x_handle)
    .catch(() => undefined)
    .finally(() => refreshing.delete(u.id));
}

const xView = (u) =>
  u?.x_handle
    ? { handle: u.x_handle, name: u.x_name ?? null, avatar: u.x_avatar ?? null, followers: u.x_followers ?? null, following: u.x_following ?? null }
    : null;
const HANDLE = /^[A-Za-z0-9_]{1,15}$/;

function cleanHandle(v) {
  const h = String(v ?? '')
    .trim()
    .replace(/^@/, '')
    .replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//i, '')
    .replace(/[/?#].*$/, '');
  if (!HANDLE.test(h)) throw new ProfileError('Enter your X username, like @candybook');
  return h;
}

async function userRow(id) {
  const [u] = await query(
    `SELECT id, wallet_address, x_handle, x_name, x_avatar, x_followers, x_following, x_synced_at, x_verified_at, x_verify_tweet_url,
            x_pending_handle, x_verify_code, x_verify_code_at FROM users WHERE id = ?`,
    [id]
  );
  if (!u) throw new ProfileError('Sign in first');
  return u;
}

/** The signed-in user's own verification state (wallet page). */
export function ownView(u) {
  const fresh = u.x_verify_code && u.x_verify_code_at && Date.now() - new Date(u.x_verify_code_at).getTime() < CODE_TTL_MS;
  return {
    wallet: u.wallet_address,
    verified: Boolean(u.x_handle),
    handle: u.x_handle ?? null,
    name: u.x_name ?? null,
    x: xView(u),
    verifiedAt: u.x_verified_at ?? null,
    tweet: u.x_verify_tweet_url ?? null,
    pending: !u.x_handle && fresh ? { handle: u.x_pending_handle, code: u.x_verify_code } : null,
  };
}

export async function myProfile(user) {
  const u = await userRow(user.id);
  refreshIfStale(u);
  return ownView(u);
}

/** Gives a code to post from @handle (a new one if the handle changed or the old code is a day old). */
export async function startProfileVerify(user, handleIn) {
  const handle = cleanHandle(handleIn);
  const u = await userRow(user.id);
  if (u.x_handle) throw new ProfileError('Your profile is already verified. Unlink it first to use another X account.');
  const [taken] = await query('SELECT id FROM users WHERE x_handle = ? AND id <> ?', [handle, u.id]);
  if (taken) throw new ProfileError(`@${handle} is already linked to another wallet`);
  const fresh = u.x_verify_code && u.x_verify_code_at && Date.now() - new Date(u.x_verify_code_at).getTime() < CODE_TTL_MS;
  const same = fresh && String(u.x_pending_handle).toLowerCase() === handle.toLowerCase();
  if (same) await query('UPDATE users SET x_pending_handle = ? WHERE id = ?', [handle, u.id]);
  else await query('UPDATE users SET x_pending_handle = ?, x_verify_code = ?, x_verify_code_at = UTC_TIMESTAMP() WHERE id = ?', [handle, newCode(), u.id]);
  return ownView(await userRow(u.id));
}

/** Checks the post and links the X account to this wallet. */
export async function checkProfileVerify(user, url) {
  const u = await userRow(user.id);
  if (u.x_handle) return ownView(u);
  const view = ownView(u);
  if (!view.pending) throw new ProfileError('Get a code first');
  const handle = view.pending.handle;
  const link = tweetIdFrom(url);
  if (!link) throw new ProfileError('Paste the link to your post, like https://x.com/yourname/status/123…');
  const tweet = await fetchTweet(link.id);
  if (!tweet) throw new ProfileError("We can't see that post. Check it's public and the link is right.");
  const author = tweet.author?.userName ?? '';
  if (author.toLowerCase() !== handle.toLowerCase()) throw new ProfileError(`That post is from @${author || 'someone else'}. Post it from @${handle}.`);
  if (!String(tweet.text ?? '').toUpperCase().includes(u.x_verify_code.toUpperCase())) throw new ProfileError(`That post doesn't include your code ${u.x_verify_code}`);
  const posted = Date.parse(tweet.createdAt ?? '');
  if (Number.isFinite(posted) && posted < new Date(u.x_verify_code_at).getTime() - 60_000) throw new ProfileError('That post is older than your code. Post the code again.');
  const [taken] = await query('SELECT id FROM users WHERE x_handle = ? AND id <> ?', [author, u.id]);
  if (taken) throw new ProfileError(`@${author} is already linked to another wallet`);
  const name = String(tweet.author?.name ?? '').trim().slice(0, 64) || null;
  const clean = `https://x.com/${author}/status/${link.id}`;
  await query(
    `UPDATE users SET x_handle = ?, x_name = ?, x_verified_at = UTC_TIMESTAMP(), x_verify_tweet_url = ?,
       x_pending_handle = NULL, x_verify_code = NULL, x_verify_code_at = NULL WHERE id = ?`,
    [author, name, clean, u.id]
  );
  await syncX(u.id, author, tweet.author).catch(() => undefined);
  await txLog({ userId: u.id, kind: 'PROFILE', refId: null, stage: 'verified', ok: true, message: `Profile verified as @${author}`, details: { url: clean } });
  return ownView(await userRow(u.id));
}

export async function unlinkProfile(user) {
  await query(
    `UPDATE users SET x_handle = NULL, x_name = NULL, x_avatar = NULL, x_followers = NULL, x_following = NULL, x_synced_at = NULL,
       x_verified_at = NULL, x_verify_tweet_url = NULL WHERE id = ?`,
    [user.id]
  );
  return ownView(await userRow(user.id));
}

/** wallet -> { handle, name } for verified creators, for "by @handle" links. */
export async function verifiedByWallet(wallets) {
  const list = [...new Set(wallets.filter(Boolean))];
  if (!list.length) return new Map();
  const rows = await query(`SELECT wallet_address, x_handle, x_name, x_avatar FROM users WHERE x_handle IS NOT NULL AND wallet_address IN (${list.map(() => '?').join(', ')})`, list);
  return new Map(rows.map((r) => [r.wallet_address, { handle: r.x_handle, name: r.x_name, avatar: r.x_avatar }]));
}

/** A public profile: the wallet's verified X account (if any) and the collections it launched. */
export async function publicProfile(wallet, { page = 1, limit = 12 } = {}) {
  if (!isWalletAddress(wallet)) throw new ProfileError('Not a wallet address');
  const [[u], [count], rows] = await Promise.all([
    query(
      `SELECT id, x_handle, x_name, x_avatar, x_followers, x_following, x_synced_at, x_verified_at, x_verify_tweet_url, created_at
       FROM users WHERE wallet_address = ? ORDER BY x_handle IS NULL LIMIT 1`,
      [wallet]
    ),
    query("SELECT COUNT(*) AS n, COALESCE(SUM(minted), 0) AS minted FROM collections WHERE creator_wallet = ? AND status IN ('LIVE', 'ENDING', 'CLOSED') AND suspended = 0", [wallet]),
    query(
      `SELECT * FROM collections WHERE creator_wallet = ? AND status IN ('LIVE', 'ENDING', 'CLOSED') AND suspended = 0
       ORDER BY live_at DESC LIMIT ${Number(limit)} OFFSET ${Number((page - 1) * limit)}`,
      [wallet]
    ),
  ]);
  refreshIfStale(u);
  const phases = await loadPhases(rows.map((r) => r.id));
  const collections = rows.map((c) => publicView(c, phases.get(c.id) ?? []));
  const total = Number(count.n);
  return {
    wallet,
    verified: Boolean(u?.x_handle),
    handle: u?.x_handle ?? null,
    name: u?.x_name ?? null,
    x: xView(u),
    verifiedAt: u?.x_verified_at ?? null,
    tweet: u?.x_verify_tweet_url ?? null,
    joinedAt: u?.created_at ?? null,
    stats: { collections: total, minted: Number(count.minted) },
    collections,
    total,
    page,
    limit,
    pages: Math.max(1, Math.ceil(total / limit)),
  };
}

/** Header search: verified creators by @username or X name. */
export async function searchProfiles(q, limit = 6) {
  const term = String(q ?? '').trim().replace(/^@/, '').slice(0, 40);
  if (term.length < 2) return [];
  const esc = term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
  const rows = await query(
    `SELECT wallet_address, x_handle, x_name, x_avatar, x_followers FROM users
     WHERE x_handle IS NOT NULL AND wallet_address IS NOT NULL AND (x_handle LIKE ? OR x_name LIKE ?)
     ORDER BY (x_handle = ?) DESC, (x_handle LIKE ?) DESC, x_followers DESC LIMIT ${Number(limit)}`,
    [`%${esc}%`, `%${esc}%`, term, `${esc}%`]
  );
  return rows.map((r) => ({ wallet: r.wallet_address, handle: r.x_handle, name: r.x_name, avatar: r.x_avatar, followers: r.x_followers }));
}
