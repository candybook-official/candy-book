// Runs once when the Next.js server starts: starts the launch job worker (zip checks, uploads,
// Candy Machine deploys, closing mints and refunds).
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (!process.env.NEXT_PUBLIC_TOKEN_CA || !process.env.DB_NAME) return;
  if (process.env.LAUNCH_WORKER === 'off') return;
  const { startLaunchWorker } = await import('./lib/launch-worker');
  startLaunchWorker();
}
