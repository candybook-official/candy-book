// Central config. Server-only values must never be imported into client components.

// Read at run time, not baked in at build time (Next.js inlines `process.env.NEXT_PUBLIC_*` when
// written out literally). So the token address and ticker change with a restart, no rebuild:
// TOKEN_CA / TOKEN_SYMBOL, with the older NEXT_PUBLIC_ names still read as a fallback.
export const runtimeEnv = (name) => process.env[name] ?? '';

export const tokenCa = (runtimeEnv('TOKEN_CA') || runtimeEnv('NEXT_PUBLIC_TOKEN_CA')).trim();
export const tokenSymbol = (runtimeEnv('TOKEN_SYMBOL') || runtimeEnv('NEXT_PUBLIC_TOKEN_SYMBOL') || 'CANDYBOOK').trim();
export const cluster = process.env.NEXT_PUBLIC_SOLANA_CLUSTER || 'devnet';
export const isLaunched = Boolean(tokenCa);

export function serverConfig() {
  return {
    rpcUrl:
      process.env.SOLANA_RPC_URL ||
      (cluster === 'mainnet' ? 'https://api.mainnet-beta.solana.com' : 'https://api.devnet.solana.com'),
    priceMode: process.env.PRICE_MODE === 'live' ? 'live' : 'fixed',
    fixedTokenPrice: Number(process.env.FIXED_TOKEN_PRICE_USD || 0),
    fixedSolPrice: Number(process.env.FIXED_SOL_PRICE_USD || 0),
    solanaTrackerKey: process.env.SOLANA_TRACKER_API_KEY || '',
    // Trading the token for SOL
    slippagePct: Number(process.env.TOKEN_SLIPPAGE_PCT || 5),
    buyBufferPct: Number(process.env.NEXT_PUBLIC_TOKEN_BUY_BUFFER_PCT || 10),
    // devnet: buys/sells trade against the treasury at the fixed test price (the test token has no market)
    // mainnet: pump.fun curve -> PumpSwap after graduation -> Jupiter as fallback
    tradeMode: cluster === 'mainnet' ? 'market' : 'treasury',
    defaults: {
      feeBps: Number(process.env.FEE_BPS || 250),
      holderFeeBps: Number(process.env.HOLDER_FEE_BPS || 150),
      holderThresholdUsd: Number(process.env.HOLDER_THRESHOLD_USD || 100),
      launchFeeUsd: Number(process.env.LAUNCH_FEE_USD || 10),
      apiBuilderUsd: Number(process.env.API_BUILDER_USD || 29),
      apiProUsd: Number(process.env.API_PRO_USD || 99),
    },
    privy: {
      appId: process.env.NEXT_PUBLIC_PRIVY_APP_ID || '',
      appSecret: process.env.PRIVY_APP_SECRET || '',
      verificationKey: (process.env.PRIVY_VERIFICATION_KEY || '').replace(/\\n/g, '\n'),
    },
  };
}

/** Settings the browser needs that can change without a rebuild (written into every page by app/layout.js). */
export function publicRuntime() {
  return {
    tokenCa,
    symbol: tokenSymbol,
    xUrl: runtimeEnv('X_URL') || runtimeEnv('NEXT_PUBLIC_X_URL'),
    discordUrl: runtimeEnv('DISCORD_URL') || runtimeEnv('NEXT_PUBLIC_DISCORD_URL'),
    telegramUrl: runtimeEnv('TELEGRAM_URL') || runtimeEnv('NEXT_PUBLIC_TELEGRAM_URL'),
    daoUrl: daoUrl(),
  };
}

/**
 * Where the holder DAO lives: DAO_URL (e.g. https://dao.candybook.fun, once that subdomain points at this
 * app) or /dao on the main site until then.
 */
export function daoUrl() {
  const site = (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000').replace(/\/+$/, '');
  return (runtimeEnv('DAO_URL') || `${site}/dao`).replace(/\/+$/, '');
}
