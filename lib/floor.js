import { query } from './db';
import { getPhases, phaseState } from './collections';
import { curvePriceCents } from './curve.mjs';
import { PREVIEW_MAX } from './market';

/*
 * "Buy floor": the cheapest way to get `count` NFTs of a collection right now, from holder listings,
 * the pool and the mint (a random one), cheapest first. Ties go to a listing, then the pool, then the
 * mint. The pool and the mint share one bonding curve, so each one bought there steps the price up.
 */

/** Live phases the buyer can mint in, cheapest first: [{ idx, cents, left }] (left: Infinity when unlimited). */
async function mintPhases(user, c) {
  const live = (await getPhases(c.id)).filter((p) => phaseState(p) === 'live');
  if (!live.length) return [];
  if (!user?.wallet_address) {
    // Signed out: the price anyone can mint at (the buy still checks eligibility).
    const open = live.filter((p) => p.gate === 'public');
    return (open.length ? open : live).map((p) => ({ idx: p.idx, cents: Number(p.price_cents), left: Infinity })).sort((a, b) => a.cents - b.cents);
  }
  const { eligibilityFor } = await import('./mint');
  const elig = new Map((await eligibilityFor(user, c.id).catch(() => [])).map((e) => [e.idx, e]));
  return live
    .map((p) => {
      const e = elig.get(p.idx);
      if (!e?.ok) return null;
      const left = e.limit ? Math.max(0, Number(e.limit) - Number(e.minted || 0)) : Infinity;
      return left > 0 ? { idx: p.idx, cents: Number(p.price_cents), left } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.cents - b.cents);
}

/**
 * The plan for buying `count` at the floor: { available, count, listings, pool, mint, phase, totalUsd,
 * fromUsd, toUsd }. `available` is the most that can be bought this way right now.
 */
export async function floorPlan(user, c, count) {
  const wallet = user?.wallet_address ?? null;
  const want = Math.min(PREVIEW_MAX, Math.max(1, Math.round(Number(count) || 1)));
  const listedWhere = `collection_id = ? AND status = 'ACTIVE' AND (reserved_until IS NULL OR reserved_until < UTC_TIMESTAMP()) ${wallet ? 'AND seller_wallet <> ?' : ''}`;
  const listedArgs = wallet ? [c.id, wallet] : [c.id];
  // Only the cheapest `want` listings can be part of the plan; the rest are just counted.
  const [listedRows, [{ n: listedCount }]] = await Promise.all([
    query(`SELECT usd_cents FROM market_listings WHERE ${listedWhere} ORDER BY usd_cents ASC, created_at ASC LIMIT ${want}`, listedArgs),
    query(`SELECT COUNT(*) AS n FROM market_listings WHERE ${listedWhere}`, listedArgs),
  ]);
  const listings = listedRows.map((r) => Number(r.usd_cents));

  const minting = !c.external && c.status === 'LIVE' && !Number(c.suspended) && Number(c.minted) < Number(c.supply);
  const curve = c.pricing === 'curve' && Boolean(c.collection_address) && !Number(c.suspended);
  let poolLeft = 0;
  let idx = 0;
  if (curve) {
    const { curveIndex } = await import('./pool');
    const [[{ n }], i] = await Promise.all([
      query('SELECT COUNT(*) AS n FROM pool_items WHERE collection_id = ? AND (reserved_until IS NULL OR reserved_until < UTC_TIMESTAMP())', [c.id]),
      curveIndex(c.id),
    ]);
    poolLeft = Number(n);
    idx = i;
  }
  const phases = minting ? await mintPhases(user, c) : [];
  const phase = phases[0] ?? null;
  let mintLeft = phase ? Math.min(Number(c.supply) - Number(c.minted), phase.left) : 0;
  const available = Math.min(PREVIEW_MAX, Number(listedCount) + poolLeft + mintLeft);

  let li = 0;
  let steps = 0;
  const picks = { listings: 0, pool: 0, mint: 0 };
  const prices = [];
  for (let k = 0; k < Math.min(want, available); k++) {
    const opts = [];
    if (li < listings.length) opts.push({ src: 'listings', cents: listings[li] });
    if (curve && poolLeft > 0) opts.push({ src: 'pool', cents: curvePriceCents(c.curve_start_cents, c.curve_step_bps, idx + steps) });
    if (mintLeft > 0) opts.push({ src: 'mint', cents: curve ? curvePriceCents(c.curve_start_cents, c.curve_step_bps, idx + steps) : phase.cents });
    if (!opts.length) break;
    const best = opts.reduce((b, o) => (o.cents < b.cents ? o : b));
    picks[best.src]++;
    prices.push(best.cents);
    if (best.src === 'listings') li++;
    if (best.src === 'pool') {
      poolLeft--;
      steps++;
    }
    if (best.src === 'mint') {
      mintLeft--;
      if (curve) steps++;
    }
  }
  const total = prices.reduce((a, b) => a + b, 0);
  return {
    available,
    count: prices.length,
    ...picks,
    phase: picks.mint ? phase.idx : null,
    totalUsd: total / 100,
    fromUsd: prices.length ? Math.min(...prices) / 100 : null,
    toUsd: prices.length ? Math.max(...prices) / 100 : null,
  };
}
