// Settings that can change without a rebuild (token address, ticker, social links). On the server
// they're read from the environment; in the browser from window.__CB, which app/layout.js writes
// into every page before any script runs.
const fromEnv = (name) => (typeof process !== 'undefined' && process.env ? process.env[name] : '') || '';

function load() {
  if (typeof window !== 'undefined') return window.__CB || {};
  return {
    tokenCa: (fromEnv('TOKEN_CA') || fromEnv('NEXT_PUBLIC_TOKEN_CA')).trim(),
    symbol: (fromEnv('TOKEN_SYMBOL') || fromEnv('NEXT_PUBLIC_TOKEN_SYMBOL')).trim(),
    xUrl: fromEnv('X_URL') || fromEnv('NEXT_PUBLIC_X_URL'),
    discordUrl: fromEnv('DISCORD_URL') || fromEnv('NEXT_PUBLIC_DISCORD_URL'),
    telegramUrl: fromEnv('TELEGRAM_URL') || fromEnv('NEXT_PUBLIC_TELEGRAM_URL'),
    daoUrl: (fromEnv('DAO_URL') || `${(fromEnv('NEXT_PUBLIC_SITE_URL') || 'http://localhost:3000').replace(/\/+$/, '')}/dao`).replace(/\/+$/, ''),
  };
}

export const runtime = load();
export const runtimeSymbol = runtime.symbol || 'CANDYBOOK';
