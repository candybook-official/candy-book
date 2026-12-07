import { query } from './db';
import { getSettings } from './settings';
import { getTokenMeta } from './token-market';

// Numbers for the home page: what's happened on Candybook so far, and the live fee settings.
// Cached for a minute, and never throws: the home page must load even if the database is slow.

const TTL_MS = 60_000;
let cache = { at: 0, value: null };

const compact = (n) => new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

export async function homeStats() {
  if (cache.value && Date.now() - cache.at < TTL_MS) return cache.value;
  const value = { collections: 0, minted: 0, sales: 0, burned: null, fees: null };
  try {
    const s = await getSettings();
    value.fees = { pct: s.feeBps / 100, holderPct: s.holderFeeBps / 100, holderUsd: s.holderThresholdUsd, launchUsd: s.launchFeeUsd };
  } catch {
    // keep the page's wording without numbers
  }
  try {
    const [[c], [m], [t], [b]] = await Promise.all([
      query("SELECT COUNT(*) AS n FROM collections WHERE external = 0 AND status IN ('LIVE', 'ENDING', 'CLOSED')"),
      query("SELECT COUNT(*) AS n FROM mints WHERE status = 'CONFIRMED'"),
      query("SELECT COUNT(*) AS n FROM market_trades WHERE kind IN ('buy', 'accept') AND status = 'CONFIRMED'"),
      query('SELECT COALESCE(SUM(burn_raw), 0) AS raw FROM fee_ledger'),
    ]);
    value.collections = Number(c.n);
    value.minted = Number(m.n);
    value.sales = Number(t.n);
    // never hold the home page for the token lookup
    const meta = await Promise.race([getTokenMeta().catch(() => null), new Promise((r) => setTimeout(() => r(null), 2500))]);
    if (meta && BigInt(b.raw) > 0n) value.burned = compact(Number(BigInt(b.raw)) / 10 ** meta.decimals);
  } catch {
    // leave the zeros: the stats strip hides itself
  }
  cache = { at: Date.now(), value };
  return value;
}
