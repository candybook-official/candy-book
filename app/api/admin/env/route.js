import { PublicKey } from '@solana/web3.js';
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, unpackMint } from '@solana/spl-token';
import { route } from '../../../../lib/api';
import { AdminError, audit, requireAdmin } from '../../../../lib/admin';
import { cluster, publicRuntime, tokenCa, tokenSymbol } from '../../../../lib/config';
import { envFileKeys, restartSoon, setEnvValues, underPm2 } from '../../../../lib/env-file';
import { envStatus } from '../../../../lib/env-status';
import { getConnection } from '../../../../lib/solana';
import { diagnoseMarket, marketSnapshot, pauseTokenMonitor, resumeTokenMonitor, setRouteOverride } from '../../../../lib/token-market';
import { STARTED_AT } from '../../../../lib/started';
import { setTokenSourceOrder, testPriceSources, tokenSourceOrder, TOKEN_SOURCES } from '../../../../lib/price';

export const dynamic = 'force-dynamic';

/** Is this a real token mint on the site's network? */
async function checkMint(address) {
  let key;
  try {
    key = new PublicKey(String(address ?? '').trim());
  } catch {
    return { ok: false, error: "That isn't a Solana address" };
  }
  try {
    const info = await getConnection().getAccountInfo(key);
    if (!info) return { ok: false, error: `No account at this address on ${cluster}. Check the address and the network.` };
    const isToken = info.owner.equals(TOKEN_PROGRAM_ID);
    if (!isToken && !info.owner.equals(TOKEN_2022_PROGRAM_ID)) return { ok: false, error: "This address isn't a token mint (copy the token's contract address)" };
    const mint = unpackMint(key, info, info.owner);
    return { ok: true, mint: key.toBase58(), decimals: mint.decimals, program: isToken ? 'Token' : 'Token-2022', supply: mint.supply.toString() };
  } catch (e) {
    return { ok: false, error: `Couldn't check the address: ${e.message}` };
  }
}

const cleanUrl = (v, name) => {
  const s = String(v ?? '').trim();
  if (!s) return '';
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new AdminError(`${name}: enter a full link starting with https://`);
  }
  if (u.protocol !== 'https:') throw new AdminError(`${name}: the link must start with https://`);
  return u.toString().replace(/\/$/, '');
};

/** Writes the values (and any older NEXT_PUBLIC_ copies of them that are still in the file), then restarts. */
async function saveAndRestart(values, legacy) {
  const present = await envFileKeys();
  const all = { ...values };
  for (const [key, old] of Object.entries(legacy)) if (present.has(old)) all[old] = values[key];
  try {
    await setEnvValues(all);
  } catch (e) {
    throw new AdminError(`Couldn't write .env.local: ${e.message}`);
  }
  const restarting = await restartSoon();
  return {
    restarting,
    message: restarting
      ? 'Saved. Restarting the site…'
      : underPm2()
        ? "Saved, but the restart couldn't be started. Run: pm2 restart candybook"
        : "Saved to .env.local. This server isn't run by pm2, so restart it yourself to use the new values.",
  };
}

async function view() {
  const [groups, market, order] = await Promise.all([envStatus(), marketSnapshot().catch((e) => ({ error: e.message })), tokenSourceOrder()]);
  return { groups, market, priceSources: { order, all: TOKEN_SOURCES }, current: { ...publicRuntime(), tokenCa, symbol: tokenSymbol }, pm2: underPm2(), startedAt: STARTED_AT, cluster };
}

/** GET: the environment checklist, the token market and the values that can be changed here (admins only). */
export const GET = route(
  async ({ user }) => {
    requireAdmin(user);
    return view();
  },
  { scope: 'admin', max: 120 }
);

/**
 * Body: { action: 'check_mint', address }
 *       { action: 'save_token', address, symbol }        → TOKEN_CA / TOKEN_SYMBOL, then restart
 *       { action: 'save_links', xUrl, discordUrl, telegramUrl } → X_URL / DISCORD_URL / TELEGRAM_URL, then restart
 *       { action: 'monitor', on }                         → start / stop the graduation monitor
 *       { action: 'route', value: 'auto' | 'curve' | 'amm' } → pick where buys and sells go
 *       { action: 'recheck' }                             → look again where the token trades
 *       { action: 'price_sources', order: [...] }         → which free price sources to use, in order
 *       { action: 'test_prices' }                         → ask every price source once and show the answers
 */
export const POST = route(
  async ({ request, user }) => {
    requireAdmin(user);
    const b = (await request.json().catch(() => null)) ?? {};
    switch (b.action) {
      case 'check_mint':
        return checkMint(b.address);
      case 'save_token': {
        const check = await checkMint(b.address);
        if (!check.ok) throw new AdminError(check.error);
        const ticker = String(b.symbol ?? '').trim().replace(/^\$/, '').toUpperCase();
        if (!/^[A-Z0-9]{1,16}$/.test(ticker)) throw new AdminError('Ticker: letters and numbers only, up to 16');
        const r = await saveAndRestart({ TOKEN_CA: check.mint, TOKEN_SYMBOL: ticker }, { TOKEN_CA: 'NEXT_PUBLIC_TOKEN_CA', TOKEN_SYMBOL: 'NEXT_PUBLIC_TOKEN_SYMBOL' });
        await audit(user, 'update_token', check.mint, { from: tokenCa || null, to: check.mint, symbol: ticker });
        return { ok: true, mint: check.mint, ...r };
      }
      case 'save_links': {
        const values = { X_URL: cleanUrl(b.xUrl, 'X'), DISCORD_URL: cleanUrl(b.discordUrl, 'Discord'), TELEGRAM_URL: cleanUrl(b.telegramUrl, 'Telegram') };
        const r = await saveAndRestart(values, { X_URL: 'NEXT_PUBLIC_X_URL', DISCORD_URL: 'NEXT_PUBLIC_DISCORD_URL', TELEGRAM_URL: 'NEXT_PUBLIC_TELEGRAM_URL' });
        await audit(user, 'update_links', null, values);
        return { ok: true, ...r };
      }
      case 'monitor':
        if (!tokenCa) throw new AdminError('Set the token address first');
        await (b.on ? resumeTokenMonitor() : pauseTokenMonitor());
        await audit(user, b.on ? 'start_token_monitor' : 'stop_token_monitor', tokenCa, null);
        return view();
      case 'route': {
        try {
          await setRouteOverride(String(b.value ?? ''));
        } catch (e) {
          throw new AdminError(e.message);
        }
        await audit(user, 'token_route', tokenCa, { route: b.value });
        return view();
      }
      case 'recheck':
        try {
          return { diag: await diagnoseMarket(), ...(await view()) };
        } catch (e) {
          throw new AdminError(e.message);
        }
      case 'price_sources': {
        let order;
        try {
          order = await setTokenSourceOrder(b.order);
        } catch (e) {
          throw new AdminError(e.message);
        }
        await audit(user, 'price_sources', null, { order });
        return view();
      }
      case 'test_prices':
        return { test: await testPriceSources() };
      default:
        throw new AdminError('Bad request');
    }
  },
  { scope: 'admin', max: 60 }
);
