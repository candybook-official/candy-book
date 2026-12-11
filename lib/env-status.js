import bs58 from 'bs58';
import { Keypair } from '@solana/web3.js';
import { getPool } from './db';
import { runtimeEnv, tokenCa, tokenSymbol, publicRuntime } from './config';
import { adminWallets } from './admin';
import { raffleKeypair } from './keys';

/*
 * What admin → Environment shows: every setting the site needs, whether it's set, and (for values
 * that aren't secret) what it is. Secrets are never sent to the browser, only "set" / "not set";
 * server wallets show their public address.
 *
 * NEXT_PUBLIC_* values are baked in when the site is built, so each one is compared with .env.local:
 * if they differ, the site needs a rebuild to pick the new value up.
 */

// Written out literally so Next.js bakes in the build-time value to compare against.
const BUILT = {
  NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL || '',
  NEXT_PUBLIC_DOCS_URL: process.env.NEXT_PUBLIC_DOCS_URL || '',
  NEXT_PUBLIC_SOLANA_CLUSTER: process.env.NEXT_PUBLIC_SOLANA_CLUSTER || '',
  NEXT_PUBLIC_PRIVY_APP_ID: process.env.NEXT_PUBLIC_PRIVY_APP_ID || '',
};

const has = (k) => Boolean(runtimeEnv(k).trim());
const host = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return 'not a valid URL';
  }
};
const row = (label, status, value, hint) => ({ label, status, value, hint: hint || null });
const secret = (label, key, hint, required = true) => row(label, has(key) ? 'ok' : required ? 'missing' : 'off', has(key) ? 'set' : `not set (${key})`, hint);

function baked(label, key, required = true) {
  const now = runtimeEnv(key);
  const built = BUILT[key];
  if (!now && !built) return row(label, required ? 'missing' : 'off', `not set (${key})`);
  if (now !== built) return row(label, 'warn', now || '(empty)', `Changed since the last build (built with "${built || 'empty'}"): run npm run build, then restart.`);
  return row(label, 'ok', now);
}

function walletRow(name, role) {
  const key = `${name}_SECRET_KEY`;
  const raw = runtimeEnv(key).trim();
  if (!raw) return row(`${name[0]}${name.slice(1).toLowerCase().replace('_', ' ')} wallet`, 'missing', `not set (${key})`, role);
  try {
    const kp = Keypair.fromSecretKey(bs58.decode(raw));
    return row(`${name[0]}${name.slice(1).toLowerCase().replace('_', ' ')} wallet`, 'ok', kp.publicKey.toBase58(), role);
  } catch {
    return row(`${name[0]}${name.slice(1).toLowerCase().replace('_', ' ')} wallet`, 'missing', `${key} isn't a valid secret key`, role);
  }
}

export async function envStatus() {
  const cluster = runtimeEnv('NEXT_PUBLIC_SOLANA_CLUSTER') || 'devnet';
  const mainnet = cluster === 'mainnet';
  const rpc = runtimeEnv('SOLANA_RPC_URL');
  const das = runtimeEnv('DAS_RPC_URL');
  const priceMode = runtimeEnv('PRICE_MODE') === 'live' ? 'live' : 'fixed';
  const pub = publicRuntime();

  let db = row('Database', 'missing', 'not configured (DB_NAME, DB_USER, DB_PASSWORD)');
  const pool = getPool();
  if (pool) {
    try {
      await pool.query('SELECT 1');
      db = row('Database', 'ok', `connected · ${runtimeEnv('DB_NAME')}`);
    } catch (e) {
      db = row('Database', 'missing', `can't connect: ${e.code || e.message}`);
    }
  }

  const netOf = (url) => (/devnet/i.test(url) ? 'devnet' : /mainnet/i.test(url) ? 'mainnet' : null);
  const rpcRow = !rpc
    ? row('Solana RPC', mainnet ? 'missing' : 'warn', `not set (SOLANA_RPC_URL): using the public ${cluster} RPC`, 'The public RPC is rate limited. Use Helius.')
    : netOf(rpc) && netOf(rpc) !== cluster
      ? row('Solana RPC', 'missing', `${host(rpc)} is a ${netOf(rpc)} RPC`, `The site is on ${cluster}: use a ${cluster} RPC.`)
      : row('Solana RPC', 'ok', `${host(rpc)} (key hidden)`);
  const dasRow = !das
    ? row('NFT index (DAS)', 'ok', 'uses the Solana RPC')
    : netOf(das) && netOf(das) !== cluster
      ? row('NFT index (DAS)', 'missing', `${host(das)} is a ${netOf(das)} URL`, `Use a ${cluster} URL, or leave DAS_RPC_URL empty.`)
      : row('NFT index (DAS)', 'ok', `${host(das)} (key hidden)`);

  const admins = adminWallets();
  return [
    {
      title: 'Site',
      rows: [
        baked('Site URL', 'NEXT_PUBLIC_SITE_URL'),
        baked('Docs URL', 'NEXT_PUBLIC_DOCS_URL', false),
        row('DAO URL', 'ok', runtimeEnv('DAO_URL') ? host(runtimeEnv('DAO_URL')) : `not set: the DAO is at ${publicRuntime().daoUrl}`),
        row('Port', 'ok', runtimeEnv('PORT') || '3000'),
        row('Launch worker', runtimeEnv('LAUNCH_WORKER') === 'off' ? 'warn' : 'ok', runtimeEnv('LAUNCH_WORKER') === 'off' ? 'off (LAUNCH_WORKER=off): launches, refunds and trade clean-up don\'t run' : 'on'),
        row('Admins', admins.length ? 'ok' : 'warn', admins.length ? `${admins.length} wallet${admins.length === 1 ? '' : 's'} in ADMIN_WALLETS` : 'none in ADMIN_WALLETS (users.is_admin only)'),
      ],
    },
    {
      title: 'Token',
      rows: [
        row(`Token ($${tokenSymbol})`, tokenCa ? 'ok' : 'missing', tokenCa || 'not set (TOKEN_CA)'),
        row('Social links', pub.xUrl || pub.discordUrl || pub.telegramUrl ? 'ok' : 'off', [pub.xUrl && 'X', pub.discordUrl && 'Discord', pub.telegramUrl && 'Telegram'].filter(Boolean).join(' · ') || 'none set'),
      ],
    },
    {
      title: 'Solana',
      rows: [
        baked('Network', 'NEXT_PUBLIC_SOLANA_CLUSTER'),
        rpcRow,
        dasRow,
      ],
    },
    {
      title: 'Prices and swaps',
      rows: [
        row('Price mode', mainnet && priceMode !== 'live' ? 'missing' : 'ok', priceMode === 'live' ? 'live (on-chain, DexScreener, pump.fun, Jupiter)' : `fixed test prices ($${runtimeEnv('FIXED_TOKEN_PRICE_USD') || 0} / SOL $${runtimeEnv('FIXED_SOL_PRICE_USD') || 0})`, mainnet && priceMode !== 'live' ? 'Mainnet needs PRICE_MODE=live.' : null),
        secret('Solana Tracker API', 'SOLANA_TRACKER_API_KEY', 'Optional: backup for the graduation monitor only (capped per month). Prices never use it.', false),
        secret('Jupiter API', 'JUPITER_API_KEY', 'Optional: without it the public, rate-limited Jupiter API is used.', false),
        row('Slippage · buy buffer', 'ok', `${runtimeEnv('TOKEN_SLIPPAGE_PCT') || 5}% · ${runtimeEnv('NEXT_PUBLIC_TOKEN_BUY_BUFFER_PCT') || 10}%`),
      ],
    },
    {
      title: 'Sign-in (Privy)',
      rows: [baked('Privy app ID', 'NEXT_PUBLIC_PRIVY_APP_ID'), secret('Privy app secret', 'PRIVY_APP_SECRET'), secret('Privy verification key', 'PRIVY_VERIFICATION_KEY')],
    },
    { title: 'Database', rows: [db] },
    {
      title: 'Server wallets',
      rows: [
        walletRow('DEPLOYER', 'Deploys launches, pays refunds; keep a little SOL here'),
        walletRow('TREASURY', 'Gets half of every fee'),
        walletRow('SERVER_SIGNER', 'Co-signs mints'),
        walletRow('POOL', 'Bonding-curve pool'),
        walletRow('ESCROW', 'Protected launch shares'),
        walletRow('MARKET', 'Listed NFTs and offer tokens'),
        (() => {
          try {
            return row('Raffle wallet', 'ok', raffleKeypair().publicKey.toBase58(), 'Derived from the market wallet: holds raffle prizes and ticket money. Keep about 0.01 SOL here.');
          } catch {
            return row('Raffle wallet', 'missing', 'needs MARKET_SECRET_KEY', 'Derived from the market wallet.');
          }
        })(),
      ],
    },
    {
      title: 'Storage and services',
      rows: [
        secret('Bunny storage', 'BUNNY_STORAGE_KEY', `Zone ${runtimeEnv('BUNNY_STORAGE_ZONE') || '(BUNNY_STORAGE_ZONE)'}`),
        row('CDN', has('BUNNY_CDN_URL') ? 'ok' : 'missing', runtimeEnv('BUNNY_CDN_URL') || 'not set (BUNNY_CDN_URL)'),
        row('Upload folder', 'ok', runtimeEnv('UPLOAD_DIR') || 'storage/uploads'),
        secret('X verification (twitterapi.io)', 'TWITTERAPI_IO_KEY', 'Verified badges for collections and profiles.', false),
        row('Analytics (Umami Cloud)', has('UMAMI_WEBSITE_ID') || has('NEXT_PUBLIC_UMAMI_WEBSITE_ID') ? 'ok' : 'off', has('UMAMI_WEBSITE_ID') || has('NEXT_PUBLIC_UMAMI_WEBSITE_ID') ? 'on' : 'off (UMAMI_WEBSITE_ID)', 'Page views and events, no cookies.'),
      ],
    },
    {
      title: 'Email, alerts and backups',
      rows: [
        secret('Email sending (Resend)', 'RESEND_API_KEY', 'Email notifications and email alerts. The sending domain must be verified in Resend.', false),
        row('Sender', 'ok', runtimeEnv('EMAIL_FROM') || 'Candybook <hello@candybook.fun> (EMAIL_FROM)'),
        secret('Alerts to Discord', 'ALERT_DISCORD_WEBHOOK', 'Server errors, downtime and failed backups go to this channel.', false),
        row('Alerts by email', has('ALERT_EMAIL') ? 'ok' : 'off', runtimeEnv('ALERT_EMAIL') || 'not set (ALERT_EMAIL)', 'Needs RESEND_API_KEY.'),
        secret('Backup key', 'BACKUP_KEY', 'Encrypts the daily database backup. Keep a copy outside the server: without it a backup cannot be opened.', false),
      ],
    },
    {
      title: 'Discord bot',
      rows: [
        row('Application ID', has('DISCORD_APP_ID') ? 'ok' : 'off', runtimeEnv('DISCORD_APP_ID') || 'not set (DISCORD_APP_ID)'),
        secret('Public key', 'DISCORD_PUBLIC_KEY', 'Checks that interactions really come from Discord.', false),
        secret('Bot token', 'DISCORD_BOT_TOKEN', 'Gives and removes holder roles.', false),
      ],
    },
    {
      title: 'AI generator',
      rows: [
        secret('Image model API key', 'FAL_KEY', 'Runs every AI generation. Keep credits topped up with the provider.', false),
        (() => {
          const pub = runtimeEnv('AI_VAULT_PUBLIC_KEY').trim();
          const sec = runtimeEnv('AI_VAULT_SECRET_KEY').trim();
          if (!pub && !sec) return row('AI vault', 'off', 'not set (AI_VAULT_SECRET_KEY)', 'Receives every AI credit top-up. Run: npm run wallets -- AI_VAULT');
          if (!sec) return row('AI vault', 'ok', pub, 'Receives every AI credit top-up (address only).');
          try {
            const kp = Keypair.fromSecretKey(bs58.decode(sec));
            if (pub && pub !== kp.publicKey.toBase58()) return row('AI vault', 'missing', 'AI_VAULT_PUBLIC_KEY does not match AI_VAULT_SECRET_KEY');
            return row('AI vault', 'ok', kp.publicKey.toBase58(), 'Receives every AI credit top-up.');
          } catch {
            return row('AI vault', 'missing', "AI_VAULT_SECRET_KEY isn't a valid secret key");
          }
        })(),
        row('AI files folder', 'ok', runtimeEnv('AI_DIR') || 'storage/ai', 'Generations are private and kept 30 days.'),
      ],
    },
  ];
}
