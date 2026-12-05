import { verifyAccessToken, PrivyClient } from '@privy-io/node';
import { serverConfig } from './config';

let client = null;

function privyClient() {
  const { appId, appSecret } = serverConfig().privy;
  if (!appId || !appSecret) throw new Error('NEXT_PUBLIC_PRIVY_APP_ID and PRIVY_APP_SECRET must be set');
  if (!client) client = new PrivyClient({ appId, appSecret });
  return client;
}

// Returns the Privy user id for a request's bearer token, or null.
export async function getAuthUserId(request) {
  const header = request.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return null;
  const { appId, verificationKey } = serverConfig().privy;
  if (!appId || !verificationKey) return null;
  try {
    const claims = await verifyAccessToken({
      access_token: token,
      app_id: appId,
      verification_key: verificationKey,
    });
    return claims.user_id;
  } catch {
    return null;
  }
}

// Fetch the Privy user and pick out their Solana wallet and X username.
export async function getPrivyProfile(userId) {
  const user = await privyClient().users()._get(userId);
  const accounts = user?.linked_accounts || [];
  const solana = accounts.filter((a) => a.type === 'wallet' && a.chain_type === 'solana');
  const embedded = solana.find((a) => a.connector_type === 'embedded');
  const wallet = (embedded || solana[0])?.address || null;
  const x = accounts.find((a) => a.type === 'twitter_oauth');
  return { wallet, wallets: solana.map((a) => a.address), xUsername: x?.username || null };
}
