import { getPool } from '../../../lib/db';
import { tokenCa } from '../../../lib/config';
import { STARTED_AT } from '../../../lib/started';
import { health } from '../../../lib/ops';

export const dynamic = 'force-dynamic';

/**
 * For uptime monitors (e.g. UptimeRobot): 200 while the site and its database work, 503 when the
 * database is down. Also shows the Solana RPC, the background workers and the last backup.
 */
export async function GET() {
  if (!getPool()) return Response.json({ ok: true, db: 'not configured', time: new Date().toISOString(), startedAt: STARTED_AT, mint: tokenCa || null });
  const h = await health();
  return Response.json(
    {
      ok: h.ok,
      db: h.db.ok ? 'ok' : 'error',
      rpc: h.rpc.ok ? 'ok' : 'error',
      workers: h.workers.ok ? 'ok' : 'stalled',
      backup: h.backup ? (h.backup.ok ? 'ok' : 'failed') : 'none',
      lastBackupAt: h.backup?.at ?? null,
      time: new Date().toISOString(),
      startedAt: STARTED_AT,
      mint: tokenCa || null,
    },
    { status: h.ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } }
  );
}
