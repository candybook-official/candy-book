import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto';
import bs58 from 'bs58';
import { query } from './db';

/*
 * Sign-in for the Candybook phone app (candy-book-app). The app has no Privy session: the wallet signs a short
 * message over Mobile Wallet Adapter, we check the ed25519 signature and hand back a token
 * ("cbm.<payload>.<mac>") that getRequestUser accepts like a Privy token. The wallet becomes the user:
 * the account that already has it (signed in on the website) or a new wallet-only account.
 */

export class MobileAuthError extends Error {}

const TOKEN_DAYS = 30;
const CHALLENGE_MIN = 10;
const PREFIX = 'cbm.';

const secret = () =>
  createHash('sha256')
    .update('candybook:mobile-auth:v1')
    .update(process.env.MOBILE_AUTH_SECRET || process.env.PRIVY_APP_SECRET || process.env.SERVER_SIGNER_SECRET_KEY || 'unset')
    .digest();

const mac = (s) => createHmac('sha256', secret()).update(s).digest('base64url');
const same = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

function walletKey(wallet) {
  let raw;
  try {
    raw = bs58.decode(String(wallet));
  } catch {
    raw = null;
  }
  if (!raw || raw.length !== 32) throw new MobileAuthError('Not a Solana wallet address');
  return raw;
}

/** The message the wallet signs. Its nonce is a MAC of the wallet and time, so nothing is stored. */
export function challenge(wallet, domain = 'candybook.fun') {
  walletKey(wallet);
  const issuedAt = new Date().toISOString();
  const salt = randomBytes(8).toString('hex');
  const nonce = `${salt}${mac(`${wallet}|${issuedAt}|${salt}`).slice(0, 16)}`;
  const message = [
    `${domain} wants you to sign in with your Solana account:`,
    wallet,
    '',
    'Sign in to the Candybook app. This does not send a transaction or cost anything.',
    '',
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt}`,
  ].join('\n');
  return { message, nonce, issuedAt };
}

function checkMessage(wallet, message) {
  const lines = String(message).split('\n');
  if (lines[1] !== wallet) throw new MobileAuthError('This message is for another wallet');
  const nonce = lines.find((l) => l.startsWith('Nonce: '))?.slice(7) ?? '';
  const issuedAt = lines.find((l) => l.startsWith('Issued At: '))?.slice(11) ?? '';
  const salt = nonce.slice(0, 16);
  if (!same(nonce.slice(16), mac(`${wallet}|${issuedAt}|${salt}`).slice(0, 16))) throw new MobileAuthError('This sign-in message was not made by Candybook');
  const at = Date.parse(issuedAt);
  if (!(at > Date.now() - CHALLENGE_MIN * 60_000 && at < Date.now() + 60_000)) throw new MobileAuthError('That sign-in took too long. Try again.');
}

/** Ed25519 check with Node's own crypto (an SPKI wrapper around the raw 32-byte key). */
function signatureOk(wallet, message, signature) {
  const key = createPublicKey({
    key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), walletKey(wallet)]),
    format: 'der',
    type: 'spki',
  });
  // Wallets hand back raw bytes; the app sends them as base64 (base58 is accepted too).
  const tries = [];
  try {
    tries.push(Buffer.from(signature, 'base64'));
  } catch {
    // not base64
  }
  try {
    tries.push(Buffer.from(bs58.decode(signature)));
  } catch {
    // not base58
  }
  const msg = Buffer.from(message, 'utf8');
  // Some wallets return the signed payload (the message with the signature appended, or in front).
  const sigs = tries.flatMap((b) => (b.length === 64 ? [b] : b.length === msg.length + 64 ? [b.subarray(b.length - 64), b.subarray(0, 64)] : []));
  return sigs.some((sig) => verify(null, msg, key, sig));
}

/** The account for a wallet: the website account that has it, or a new wallet-only one. */
async function userForWallet(wallet) {
  const [row] = await query('SELECT id, privy_user_id, wallet_address, x_username, is_admin FROM users WHERE wallet_address = ? ORDER BY id LIMIT 1', [wallet]);
  if (row) return row;
  await query('INSERT IGNORE INTO users (privy_user_id, wallet_address) VALUES (?, ?)', [`wallet:${wallet}`, wallet]);
  const [created] = await query('SELECT id, privy_user_id, wallet_address, x_username, is_admin FROM users WHERE privy_user_id = ?', [`wallet:${wallet}`]);
  return created;
}

/** Checks the signed message and returns { token, user }. */
export async function signIn(wallet, message, signature) {
  const w = String(wallet ?? '').trim();
  walletKey(w);
  checkMessage(w, message);
  if (!signatureOk(w, String(message), String(signature ?? ''))) throw new MobileAuthError("The signature doesn't match this wallet");
  const user = await userForWallet(w);
  const payload = Buffer.from(JSON.stringify({ u: Number(user.id), w, exp: Math.floor(Date.now() / 1000) + TOKEN_DAYS * 86400 })).toString('base64url');
  return { token: `${PREFIX}${payload}.${mac(payload)}`, user: { id: Number(user.id), wallet: w, x: user.x_username ?? null } };
}

export const isMobileToken = (token) => typeof token === 'string' && token.startsWith(PREFIX);

/** The user for an app token, or null. The wallet in the token must still be the account's wallet. */
export async function userFromMobileToken(token) {
  if (!isMobileToken(token)) return null;
  const [payload, sig] = token.slice(PREFIX.length).split('.');
  if (!payload || !sig || !same(sig, mac(payload))) return null;
  let data;
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString());
  } catch {
    return null;
  }
  if (!(data.exp * 1000 > Date.now())) return null;
  const [row] = await query('SELECT id, privy_user_id, wallet_address, x_username, is_admin FROM users WHERE id = ?', [data.u]);
  if (!row || row.wallet_address !== data.w) return null;
  return row;
}
