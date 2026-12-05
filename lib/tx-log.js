import { query } from './db';

const json = (v) => JSON.stringify(v ?? null, (_k, x) => (typeof x === 'bigint' ? x.toString() : x));

/** One step of a transaction (prepare / simulate / send / confirm), for debugging. Never throws. */
export async function txLog({ userId = null, kind, refId = null, stage, ok, message, details }) {
  try {
    await query('INSERT INTO tx_log (user_id, kind, ref_id, stage, ok, message, details) VALUES (?, ?, ?, ?, ?, ?, ?)', [
      userId,
      kind,
      refId,
      String(stage).slice(0, 40),
      ok ? 1 : 0,
      String(message).slice(0, 500),
      json(details),
    ]);
  } catch (e) {
    console.error('[tx-log]', e.message);
  }
}
