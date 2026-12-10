import { getAuthUserId, getPrivyProfile } from './auth';
import { query } from './db';
import { isMobileToken, userFromMobileToken } from './mobile-auth';

/** Saves (or refreshes) a Privy user in the users table and returns the row. */
export async function upsertUser(privyUserId) {
  const profile = await getPrivyProfile(privyUserId);
  await query(
    `INSERT INTO users (privy_user_id, wallet_address, x_username)
     VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE wallet_address = VALUES(wallet_address), x_username = VALUES(x_username)`,
    [privyUserId, profile.wallet, profile.xUsername]
  );
  const [user] = await query(
    'SELECT id, privy_user_id, wallet_address, x_username, is_admin, created_at FROM users WHERE privy_user_id = ?',
    [privyUserId]
  );
  return { user, wallets: profile.wallets };
}

/** The signed-in user for an API request (from the Privy bearer token, or the phone app's token), or null. */
export async function getRequestUser(request) {
  // The Candybook phone app signs in with its wallet and sends its own token (see lib/mobile-auth.js).
  const header = request.headers.get('authorization') || '';
  if (isMobileToken(header.slice(7))) return userFromMobileToken(header.slice(7));
  const privyUserId = await getAuthUserId(request);
  if (!privyUserId) return null;
  const [row] = await query('SELECT id, privy_user_id, wallet_address, x_username, is_admin FROM users WHERE privy_user_id = ?', [
    privyUserId,
  ]);
  // A user who signed in with X or email gets their wallet a moment later: refresh until it's saved.
  if (row?.wallet_address) return row;
  return (await upsertUser(privyUserId)).user;
}
