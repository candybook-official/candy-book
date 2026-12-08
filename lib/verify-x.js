import { randomInt } from 'node:crypto';
import { query } from './db';
import { CollectionError, getCollection, getOwnedCollection, ownerViewFull } from './collections';
import { txLog } from './tx-log';

/*
 * Verified badge: the creator proves they run the collection's X account. We give them a one-time code,
 * they post it from that account and paste the post link, and we read the post through twitterapi.io
 * (TWITTERAPI_IO_KEY in .env.local). The post must come from the X account on the collection page,
 * contain the code, and be newer than the code. Changing the collection's X account removes the badge.
 */

const API = 'https://api.twitterapi.io/twitter/tweets';
const CODE_TTL_MS = 24 * 60 * 60_000;
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const handleOf = (xUrl) => /x\.com\/([A-Za-z0-9_]{1,15})\/?$/i.exec(xUrl || '')?.[1] ?? null;

export function newCode() {
  let s = '';
  for (let i = 0; i < 6; i++) s += LETTERS[randomInt(LETTERS.length)];
  return `CANDY-${s}`;
}

function launched(c) {
  if (!['LIVE', 'ENDING', 'CLOSED', 'EXTERNAL'].includes(c.status)) throw new CollectionError('You can verify once the collection is live');
}

/** Gives the creator a code to post (a fresh one if the old one is over a day old). */
export async function startVerify(user, id) {
  const c = await getOwnedCollection(user, id);
  launched(c);
  if (c.verified) throw new CollectionError('This collection is already verified');
  const handle = handleOf(c.x_url);
  if (!handle) throw new CollectionError("Add your collection's X account first (Details, X link), then verify");
  const fresh = c.verify_code && c.verify_code_at && Date.now() - new Date(c.verify_code_at).getTime() < CODE_TTL_MS;
  if (!fresh) await query('UPDATE collections SET verify_code = ?, verify_code_at = UTC_TIMESTAMP() WHERE id = ?', [newCode(), c.id]);
  return ownerViewFull(await getCollection(c.id));
}

export function tweetIdFrom(url) {
  const m = /^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/status(?:es)?\/(\d{5,25})/i.exec(String(url ?? '').trim());
  return m ? { handle: m[1], id: m[2] } : null;
}

export async function fetchTweet(id) {
  const key = process.env.TWITTERAPI_IO_KEY;
  if (!key) throw new CollectionError("X checks aren't set up on this server yet");
  let res;
  try {
    res = await fetch(`${API}?tweet_ids=${encodeURIComponent(id)}`, { headers: { 'X-API-Key': key }, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new CollectionError("Couldn't reach X. Try again in a minute.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || data?.status === 'error') throw new CollectionError("Couldn't read that post from X. Try again in a minute.");
  return (data?.tweets ?? []).find((t) => t?.id === id) ?? null;
}

/** Checks the post the creator linked and turns the badge on. */
export async function checkVerify(user, id, url) {
  const c = await getOwnedCollection(user, id);
  launched(c);
  if (c.verified) return ownerViewFull(c);
  if (!c.verify_code) throw new CollectionError('Get a code first');
  const handle = handleOf(c.x_url);
  if (!handle) throw new CollectionError("Add your collection's X account first");
  const link = tweetIdFrom(url);
  if (!link) throw new CollectionError('Paste the link to your post, like https://x.com/yourname/status/123…');
  const tweet = await fetchTweet(link.id);
  if (!tweet) throw new CollectionError("We can't see that post. Check it's public and the link is right.");
  const author = tweet.author?.userName ?? '';
  if (author.toLowerCase() !== handle.toLowerCase()) throw new CollectionError(`That post is from @${author || 'someone else'}. Post it from @${handle}, the X account on your collection page.`);
  if (!String(tweet.text ?? '').toUpperCase().includes(c.verify_code.toUpperCase())) throw new CollectionError(`That post doesn't include your code ${c.verify_code}`);
  const posted = Date.parse(tweet.createdAt ?? '');
  if (Number.isFinite(posted) && c.verify_code_at && posted < new Date(c.verify_code_at).getTime() - 60_000) throw new CollectionError('That post is older than your code. Post the code again.');
  const clean = `https://x.com/${author}/status/${link.id}`;
  await query('UPDATE collections SET verified = 1, verified_at = UTC_TIMESTAMP(), verify_tweet_url = ?, verify_code = NULL WHERE id = ?', [clean, c.id]);
  await txLog({ userId: user.id, kind: 'VERIFY', refId: c.id, stage: 'verified', ok: true, message: `${c.name} verified via @${author}`, details: { url: clean } });
  return ownerViewFull(await getCollection(c.id));
}

/** An X account's public details (name, picture, follower counts) from twitterapi.io, or null. */
export async function fetchXUser(handle) {
  const key = process.env.TWITTERAPI_IO_KEY;
  if (!key || !handle) return null;
  try {
    const res = await fetch(`https://api.twitterapi.io/twitter/user/info?userName=${encodeURIComponent(handle)}`, {
      headers: { 'X-API-Key': key },
      signal: AbortSignal.timeout(10_000),
    });
    const d = await res.json().catch(() => null);
    if (!res.ok || d?.status === 'error' || !d?.data?.userName) return null;
    return d.data;
  } catch {
    return null;
  }
}
