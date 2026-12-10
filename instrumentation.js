// Runs once when the Next.js server starts: starts the launch job worker (zip checks, uploads,
// Candy Machine deploys, closing mints and refunds).
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const env = process.env;
  if (!(env['TOKEN_CA'] || env['NEXT_PUBLIC_TOKEN_CA']) || !env.DB_NAME) return;
  if (process.env.LAUNCH_WORKER === 'off') return;
  const { startLaunchWorker } = await import('./lib/launch-worker');
  startLaunchWorker();
  // Watches the token's market cap and spots graduation (pump.fun → PumpSwap); admins can stop it.
  const { ensureTokenMonitor } = await import('./lib/token-market');
  ensureTokenMonitor();
  // DAO: posts new and closed votes to the DAO Discord webhook (when one is set in /admin > DAO).
  const { ensureDaoWorker } = await import('./lib/dao');
  ensureDaoWorker();
  // Raffles: draws at the end, settles transactions that never came back.
  const { ensureRaffleWorker } = await import('./lib/raffles');
  ensureRaffleWorker();
  // Discord holder roles: re-checks linked wallets and updates roles.
  const { ensureDiscordWorker } = await import('./lib/discord');
  ensureDiscordWorker();
  // AI generator: sends queued runs, collects results, refunds failures, adds paid credits, removes expired files.
  const { ensureAiWorker } = await import('./lib/ai');
  ensureAiWorker();
  // Price alerts, mint reminders and IndexNow pings for new pages.
  const { ensureGrowthWorker } = await import('./lib/growth-worker');
  ensureGrowthWorker();
}
