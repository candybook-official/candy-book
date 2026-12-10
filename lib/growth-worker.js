/*
 * One worker for the "come back" features: price alerts, mint reminders and creators' announcements every
 * minute, IndexNow every ten; the site watchdog every five and the daily backup. Each job is skipped while its previous run is still going.
 */

const busy = new Set();
async function once(name, fn) {
  if (busy.has(name)) return;
  busy.add(name);
  try {
    await fn();
  } catch (e) {
    console.error(`[growth] ${name}`, e?.message ?? e);
  } finally {
    busy.delete(name);
  }
}

let ticks = 0;
async function tick() {
  ticks += 1;
  const ops = await import('./ops');
  ops.heartbeat();
  // Site health every 5 minutes (database, Solana RPC, backups); the daily encrypted backup.
  if (ticks % 5 === 1) once('watchdog', ops.runWatchdog);
  if (ticks % 10 === 3) once('backup', ops.runDailyBackup);
  const { runAlerts, runReminders } = await import('./alerts');
  await once('alerts', runAlerts);
  await once('reminders', runReminders);
  const { runAnnouncements } = await import('./creator');
  await once('announcements', runAnnouncements);
  if (ticks % 10 === 1) {
    const { runIndexNow } = await import('./indexnow');
    await once('indexnow', runIndexNow);
  }
}

export function ensureGrowthWorker() {
  if (globalThis.__cbGrowthWorker) return;
  globalThis.__cbGrowthWorker = setInterval(() => tick().catch(() => undefined), 60_000);
  setTimeout(() => tick().catch(() => undefined), 15_000);
}
