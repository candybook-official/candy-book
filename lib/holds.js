import { query } from './db';

/*
 * Handing back what a prepared transaction held (an NFT to mint, a listing, a pool NFT, a step on the
 * curve) when the buyer cancels in their wallet, instead of making everyone wait for the hold to run out.
 *
 * Only the buyer's own transactions that are still PENDING are touched, and they stay PENDING: the
 * server co-signed them, so if one was signed somewhere else and lands anyway, the regular check for
 * stale transactions still finds it on chain and books it. Items in collections where the server hands
 * out the NFT stay held until then, so the same NFT can never go to two buyers.
 */

const MAX_IDS = 50;

/** ids: transaction ids from a prepare (mints, marketplace or pool trades). Returns { released }. */
export async function releaseHolds(user, ids) {
  const list = [...new Set((Array.isArray(ids) ? ids : []).map((x) => String(x ?? '').slice(0, 36)).filter(Boolean))].slice(0, MAX_IDS);
  if (!list.length) return { released: 0 };
  const marks = list.map(() => '?').join(', ');
  let released = 0;

  // Mints: stop counting toward the supply, the wallet's limits and the curve price.
  const m = await query(`UPDATE mints SET released = 1 WHERE id IN (${marks}) AND user_id = ? AND status = 'PENDING' AND released = 0`, [...list, user.id]);
  released += m.affectedRows ?? 0;

  // Marketplace buys / accepts: free the listing (or offer) for other buyers.
  const trades = await query(`SELECT id FROM market_trades WHERE id IN (${marks}) AND user_id = ? AND status = 'PENDING' AND released = 0`, [...list, user.id]);
  for (const t of trades) {
    await query('UPDATE market_trades SET released = 1 WHERE id = ?', [t.id]);
    await query('UPDATE market_listings SET reserved_by = NULL, reserved_until = NULL WHERE reserved_by = ?', [t.id]);
    await query('UPDATE market_offers SET reserved_by = NULL, reserved_until = NULL WHERE reserved_by = ?', [t.id]);
    await query('UPDATE market_auctions SET reserved_by = NULL, reserved_until = NULL WHERE reserved_by = ?', [t.id]);
    released++;
  }

  // Pool buys / sells: free the pool NFT and the curve step.
  const pool = await query(`SELECT id FROM pool_trades WHERE id IN (${marks}) AND user_id = ? AND status = 'PENDING' AND released = 0`, [...list, user.id]);
  for (const t of pool) {
    await query('UPDATE pool_trades SET released = 1 WHERE id = ?', [t.id]);
    await query('UPDATE pool_steps SET reserved_by = NULL, reserved_until = NULL WHERE reserved_by = ?', [t.id]);
    await query('UPDATE pool_items SET reserved_by = NULL, reserved_until = NULL WHERE reserved_by = ?', [t.id]);
    released++;
  }
  return { released };
}
