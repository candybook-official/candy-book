import { getPool } from '../../../lib/db';
import { tokenCa } from '../../../lib/config';
import { STARTED_AT } from '../../../lib/started';

export const dynamic = 'force-dynamic';

export async function GET() {
  let db = 'not configured';
  const pool = getPool();
  if (pool) {
    try {
      await pool.query('SELECT 1');
      db = 'ok';
    } catch {
      db = 'error';
    }
  }
  return Response.json({ ok: true, db, time: new Date().toISOString(), startedAt: STARTED_AT, mint: tokenCa || null });
}
