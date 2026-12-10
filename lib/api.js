import { getRequestUser } from './users';
import { limit, limitIp, tooMany } from './rate-limit';
import { CollectionError } from './collections';
import { MintError } from './mint';
import { UploadError } from './uploads';
import { WalletError } from './wallet-ops';
import { DasError } from './das';
import { NftError } from './nfts';
import { PoolError } from './pool';
import { MarketError } from './market';
import { AdminError } from './admin';
import { ProfileError } from './profiles';
import { ApiError } from './api-keys';
import { DaoError } from './dao';
import { FeaturedError } from './featured';
import { RaffleError } from './raffles';
import { DiscordError } from './discord';
import { ProjectError } from './projects';
import { AiError } from './ai/errors';
import { EmailError } from './email';
import { MobileAuthError } from './mobile-auth';
import { reportError } from './ops';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

const KNOWN = [CollectionError, MintError, UploadError, WalletError, DasError, NftError, PoolError, MarketError, AdminError, ProfileError, ApiError, DaoError, FeaturedError, RaffleError, DiscordError, ProjectError, AiError, EmailError, MobileAuthError];

/**
 * Wraps a route: signs the user in (when `auth`), rate-limits, turns our own errors into 400s with
 * their message and anything else into a generic 500 (logged).
 */
export function route(handler, { auth = true, scope = 'api', max = 30 } = {}) {
  return async (request, ctx) => {
    let user = null;
    if (!auth) {
      // Signed-out routes: limited by IP (a site-wide cap, plus this route's own when it sets a scope).
      const blocked = scope === 'api' ? limitIp(request) : limitIp(request, scope, max);
      if (blocked) return blocked;
    }
    if (auth) {
      user = await getRequestUser(request).catch(() => null);
      if (!user) return json({ error: 'Sign in first' }, 401);
      const rl = limit(scope, user.id, max);
      if (!rl.ok) return tooMany(rl);
      // The browser wallet switched to another account since sign-in: refuse any change until they sign in
      // with it (or switch back). Sending transactions is also checked against the signer on its own.
      const active = request.headers.get('x-wallet');
      if (request.method !== 'GET' && active && user.wallet_address && active !== user.wallet_address) {
        return json({ error: 'Your wallet is on a different account than the one you signed in with. Switch back, or sign out and sign in with it.', code: 'WALLET_SWITCHED' }, 409);
      }
    }
    try {
      const params = ctx?.params ? await ctx.params : {};
      return json(await handler({ request, user, params }));
    } catch (e) {
      if (KNOWN.some((K) => e instanceof K)) return json({ error: e.message }, 400);
      const path = new URL(request.url).pathname;
      console.error(`[api] ${path}`, e);
      reportError(e, { path: `${request.method} ${path}` });
      return json({ error: 'Something went wrong on our side. Try again.' }, 500);
    }
  };
}
