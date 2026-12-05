import { query } from './db';

// Collection analytics: mint progress, buyers, volume, per phase, mints per day, recent + top minters,
// top referrers, trait rarity (hidden until a hidden mint is revealed).

const traitCache = new Map(); // collectionId -> { at, value }

async function traitRarity(collectionId, supply) {
  const hit = traitCache.get(collectionId);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.value;
  const rows = await query('SELECT attributes FROM collection_items WHERE collection_id = ?', [collectionId]);
  const traits = new Map();
  for (const r of rows) {
    const attrs = typeof r.attributes === 'string' ? JSON.parse(r.attributes) : r.attributes ?? [];
    for (const a of attrs) {
      const t = String(a.trait_type);
      if (!traits.has(t)) traits.set(t, new Map());
      const v = String(a.value);
      traits.get(t).set(v, (traits.get(t).get(v) ?? 0) + 1);
    }
  }
  const value = [...traits].slice(0, 20).map(([trait, values]) => ({
    trait,
    values: [...values]
      .map(([v, n]) => ({ value: v, count: n, pct: supply ? Number(((n / supply) * 100).toFixed(2)) : 0 }))
      .sort((a, b) => a.count - b.count)
      .slice(0, 40),
  }));
  traitCache.set(collectionId, { at: Date.now(), value });
  return value;
}

export async function getAnalytics(c, phases = []) {
  const id = c.id;
  const ok = "collection_id = ? AND status = 'CONFIRMED'";
  const [totals] = await query(
    `SELECT COUNT(*) AS mints, SUM(kind = 'airdrop') AS airdrops, COUNT(DISTINCT IF(kind = 'mint', wallet, NULL)) AS buyers,
            COALESCE(SUM(usd_cents), 0) AS volume_cents, COALESCE(SUM(price_raw), 0) AS volume_raw, COALESCE(SUM(holder), 0) AS holder_mints,
            MIN(confirmed_at) AS first_mint, MAX(confirmed_at) AS last_mint
     FROM mints WHERE ${ok}`,
    [id]
  );
  const daily = await query(
    `SELECT DATE_FORMAT(confirmed_at, '%Y-%m-%d') AS day, COUNT(*) AS mints, COALESCE(SUM(usd_cents), 0) AS volume_cents
     FROM mints WHERE ${ok} AND confirmed_at > UTC_TIMESTAMP() - INTERVAL 31 DAY GROUP BY day ORDER BY day`,
    [id]
  );
  const recent = await query(`SELECT wallet, asset, signature, confirmed_at, kind FROM mints WHERE ${ok} ORDER BY confirmed_at DESC LIMIT 10`, [id]);
  const top = await query(
    `SELECT wallet, COUNT(*) AS mints FROM mints WHERE ${ok} AND kind = 'mint' GROUP BY wallet ORDER BY mints DESC, MIN(confirmed_at) LIMIT 5`,
    [id]
  );
  const byPhase = await query(`SELECT phase_idx, COUNT(*) AS mints, COALESCE(SUM(usd_cents), 0) AS volume_cents FROM mints WHERE ${ok} AND kind = 'mint' GROUP BY phase_idx`, [id]);
  const refs = await query(
    `SELECT referrer AS wallet, COUNT(*) AS mints, COALESCE(SUM(referral_raw), 0) AS earned_raw FROM mints WHERE ${ok} AND referrer IS NOT NULL
     GROUP BY referrer ORDER BY mints DESC LIMIT 5`,
    [id]
  );
  const minted = Number(totals.mints);
  const buyers = Number(totals.buyers);
  const paidMints = minted - Number(totals.airdrops ?? 0);
  const hiddenNow = Boolean(c.hidden) && !c.revealed_at;
  const phaseMap = new Map(byPhase.map((p) => [p.phase_idx, p]));
  return {
    minted,
    supply: c.supply,
    remaining: Math.max(0, c.supply - minted),
    filledPct: c.supply ? Number(((minted / c.supply) * 100).toFixed(1)) : 0,
    buyers,
    airdrops: Number(totals.airdrops ?? 0),
    volumeUsd: Number(totals.volume_cents) / 100,
    volumeRaw: String(totals.volume_raw),
    holderMints: Number(totals.holder_mints),
    avgPerBuyer: buyers ? Number((paidMints / buyers).toFixed(2)) : 0,
    firstMint: totals.first_mint,
    lastMint: totals.last_mint,
    phases: phases.map((p) => ({ idx: p.idx, name: p.name, mints: Number(phaseMap.get(p.idx)?.mints ?? 0), volumeUsd: Number(phaseMap.get(p.idx)?.volume_cents ?? 0) / 100 })),
    daily: daily.map((d) => ({ day: d.day, mints: Number(d.mints), volumeUsd: Number(d.volume_cents) / 100 })),
    recent: recent.map((r) => ({ wallet: r.wallet, asset: r.asset, signature: r.signature, at: r.confirmed_at, airdrop: r.kind === 'airdrop' })),
    topMinters: top.map((t) => ({ wallet: t.wallet, mints: Number(t.mints) })),
    topReferrers: refs.map((r) => ({ wallet: r.wallet, mints: Number(r.mints), earnedRaw: String(r.earned_raw) })),
    traits: hiddenNow ? [] : await traitRarity(id, c.supply),
  };
}

/** Up to `n` item previews (image on the CDN + name + traits). Empty for an unrevealed hidden mint. */
export async function getPreviewItems(c, n = 12) {
  if (c.hidden && !c.revealed_at && ['LIVE', 'ENDING', 'CLOSED'].includes(c.status)) return [];
  const rows = await query(
    `SELECT idx, name, image_cdn, attributes FROM collection_items WHERE collection_id = ? AND image_cdn IS NOT NULL ORDER BY idx LIMIT ${Number(n)}`,
    [c.id]
  );
  return rows.map((r) => ({ idx: r.idx, name: r.name, image: r.image_cdn, attributes: typeof r.attributes === 'string' ? JSON.parse(r.attributes) : r.attributes ?? [] }));
}
