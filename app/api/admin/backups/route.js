import { route } from '../../../../lib/api';
import { audit, requireAdmin, AdminError } from '../../../../lib/admin';
import { alertsConfigured, backupRunning, backupsConfigured, lastBackup, listBackups, runBackup } from '../../../../lib/ops';

export const dynamic = 'force-dynamic';

async function state() {
  const [last, list] = await Promise.all([lastBackup(), listBackups().catch(() => [])]);
  return { configured: backupsConfigured(), alerts: alertsConfigured(), running: backupRunning(), last, list };
}

/** Backups: whether they're set up, the last run and the files in storage. */
export const GET = route(
  async ({ user }) => {
    requireAdmin(user);
    return state();
  },
  { scope: 'admin', max: 60 }
);

/** Body: { action: 'run' } makes a backup now. */
export const POST = route(
  async ({ request, user }) => {
    requireAdmin(user);
    const b = (await request.json().catch(() => null)) ?? {};
    if (b.action !== 'run') throw new AdminError('Unknown action');
    if (!backupsConfigured()) throw new AdminError('Add BACKUP_KEY to .env.local first (Bunny storage is already used for images)');
    await runBackup().catch((e) => {
      throw new AdminError(`Backup failed: ${e.message}`);
    });
    await audit(user, 'backup.run', '');
    return state();
  },
  { scope: 'admin', max: 10 }
);
