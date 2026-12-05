import { PublicKey } from '@solana/web3.js';
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, unpackMint } from '@solana/spl-token';
import { bondingCurvePda, PUMP_SDK } from '@pump-fun/pump-sdk';
import { canonicalPumpPoolPda, isSolLikeQuoteMint, PUMP_AMM_PROGRAM_ID, PUMP_AMM_SDK } from '@pump-fun/pump-sdk/swap';
import { jupiterCanTrade } from './jupiter';
import { getConnection } from './solana';
import { query } from './db';
import { tokenCa, tokenSymbol } from './config';

/*
 * Where $CANDYBOOK trades (ported from OF On Chain, without its admin monitor):
 *  - "curve":     still on the pump.fun bonding curve
 *  - "amm":       graduated; its SOL-paired PumpSwap pool
 *  - "jupiter":   graduated, but no SOL PumpSwap pool we can use: Jupiter routes it
 *  - "migrating": curve just completed, no market yet (seconds)
 *  - "unknown":   not a pump.fun coin and no route anywhere
 * Before graduation the route is re-checked on-chain (cached a few seconds) so a trade never goes
 * to a finished curve. Graduation is saved in the settings table, per mint, and never re-checked.
 */

const g = globalThis;
const S = (g.__cbMarket ??= { meta: null, route: null, graduated: null, gradRoute: null, pool: null });

async function readSetting(k) {
  const rows = await query('SELECT v FROM settings WHERE k = ?', [k]);
  return rows[0]?.v ?? null;
}
async function writeSetting(k, v) {
  await query('INSERT INTO settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [k, v]);
}

async function isGraduated() {
  if (S.graduated === null) {
    S.graduated = !!tokenCa && (await readSetting('token_graduated_mint')) === tokenCa;
    if (S.graduated) {
      S.gradRoute = (await readSetting('token_graduated_route')) === 'jupiter' ? 'jupiter' : 'amm';
      try {
        const p = JSON.parse((await readSetting('token_pool')) || 'null');
        S.pool = p && p.mint === tokenCa ? { address: p.address, quoteMint: p.quoteMint } : null;
      } catch {
        S.pool = null;
      }
    }
  }
  return S.graduated;
}

async function markGraduated(route, pool) {
  S.graduated = true;
  S.gradRoute = route;
  S.pool = pool;
  S.route = { value: route, at: Date.now() };
  await writeSetting('token_graduated_mint', tokenCa);
  await writeSetting('token_graduated_route', route);
  await writeSetting('token_pool', pool ? JSON.stringify({ ...pool, mint: tokenCa }) : '');
  await writeSetting('token_graduated_at', new Date().toISOString());
  console.log(`[token] ${tokenCa} graduated: trades go to ${route === 'amm' ? `PumpSwap pool ${pool?.address}` : 'Jupiter'}`);
}

/** Mint facts (decimals, token program). Symbol comes from NEXT_PUBLIC_TOKEN_SYMBOL. */
export async function getTokenMeta() {
  if (!tokenCa) throw new Error('Token contract address is not set');
  if (S.meta && S.meta.value.mint === tokenCa && Date.now() - S.meta.at < 6 * 3600_000) return S.meta.value;
  const mint = new PublicKey(tokenCa);
  const info = await getConnection().getAccountInfo(mint);
  if (!info) throw new Error('Token mint not found on-chain (check NEXT_PUBLIC_TOKEN_CA and the cluster)');
  if (!info.owner.equals(TOKEN_PROGRAM_ID) && !info.owner.equals(TOKEN_2022_PROGRAM_ID)) {
    throw new Error("NEXT_PUBLIC_TOKEN_CA isn't a token mint");
  }
  const decimals = unpackMint(mint, info, info.owner).decimals;
  const value = { mint: tokenCa, symbol: tokenSymbol, decimals, tokenProgram: info.owner.toBase58() };
  S.meta = { value, at: Date.now() };
  return value;
}

/** Base mint sits after discriminator (8) + pool_bump (1) + index (2) + creator (32) in a PumpSwap pool. */
const POOL_BASE_MINT_OFFSET = 43;

async function readPool(address) {
  const info = await getConnection().getAccountInfo(address);
  if (!info || !info.owner.equals(PUMP_AMM_PROGRAM_ID)) return null;
  try {
    const pool = PUMP_AMM_SDK.decodePool(info);
    return { address: address.toBase58(), quoteMint: pool.quoteMint.toBase58(), solLike: isSolLikeQuoteMint(pool.quoteMint) };
  } catch {
    return null;
  }
}

/** The coin's PumpSwap pool: canonical pool for the curve's quote mint, canonical SOL pool, then an on-chain search. */
export async function findPumpPool(mint, curveQuoteMint) {
  const tried = new Set();
  const found = [];
  const tryKey = async (key) => {
    const k = key.toBase58();
    if (tried.has(k)) return;
    tried.add(k);
    const p = await readPool(key).catch(() => null);
    if (p) found.push(p);
  };
  if (curveQuoteMint) await tryKey(canonicalPumpPoolPda(mint, curveQuoteMint));
  await tryKey(canonicalPumpPoolPda(mint));
  if (found.some((p) => p.solLike)) return found.find((p) => p.solLike);
  try {
    const accounts = await getConnection().getProgramAccounts(PUMP_AMM_PROGRAM_ID, {
      commitment: 'confirmed',
      filters: [{ memcmp: { offset: POOL_BASE_MINT_OFFSET, bytes: mint.toBase58() } }],
      dataSlice: { offset: 0, length: 0 },
    });
    for (const a of accounts.slice(0, 10)) await tryKey(a.pubkey);
  } catch {
    // some RPCs don't allow program-wide searches
  }
  return found.find((p) => p.solLike) ?? found[0] ?? null;
}

async function checkRouteOnChain() {
  const mint = new PublicKey(tokenCa);
  const curveInfo = await getConnection().getAccountInfo(bondingCurvePda(mint));
  const curve = curveInfo ? PUMP_SDK.decodeBondingCurveNullable(curveInfo) : null;
  if (curve && !curve.complete) return { route: 'curve', pool: null };
  const quote = curve?.quoteMint && !curve.quoteMint.equals(PublicKey.default) ? curve.quoteMint : null;
  const pool = await findPumpPool(mint, quote);
  if (pool?.solLike) return { route: 'amm', pool: { address: pool.address, quoteMint: pool.quoteMint } };
  if (await jupiterCanTrade(mint.toBase58()))
    return { route: 'jupiter', pool: pool ? { address: pool.address, quoteMint: pool.quoteMint } : null };
  return { route: curve?.complete ? 'migrating' : 'unknown', pool: null };
}

/** Where buys and sells go right now. */
export async function getRoute(maxAgeSec = 5) {
  if (!tokenCa) return 'unknown';
  if (await isGraduated()) {
    if (S.gradRoute === 'amm' && S.pool) return 'amm';
    if (S.gradRoute === 'jupiter' && S.route && Date.now() - S.route.at < 600_000) return 'jupiter';
  }
  if (S.route && Date.now() - S.route.at < maxAgeSec * 1000 && S.route.value !== 'amm') return S.route.value;
  const { route, pool } = await checkRouteOnChain();
  S.route = { value: route, at: Date.now() };
  if (route === 'amm' || route === 'jupiter') await markGraduated(route, pool);
  else if (S.graduated && S.gradRoute) {
    // Was graduated but nothing answers now (RPC hiccup): keep the saved route
    S.route = { value: S.gradRoute, at: Date.now() - 540_000 };
    return S.gradRoute;
  }
  return route;
}

/** The PumpSwap pool to trade with (route "amm"). */
export async function getPumpPool() {
  if ((await isGraduated()) && S.pool) return S.pool;
  await getRoute(0);
  return S.pool;
}

/** Forget the saved route and look again (after a failed trade). */
export async function recheckRoute() {
  S.route = null;
  const before = S.gradRoute;
  S.gradRoute = null;
  const r = await getRoute(0).catch(() => null);
  if (before && r !== 'amm' && r !== 'jupiter') {
    S.gradRoute = before;
    return before;
  }
  return r ?? 'unknown';
}

// ── on-chain prices (fallbacks when Solana Tracker has no price yet) ──
const bnNum = (v) => Number(v.toString());

/** Price and market cap from the bonding curve's virtual reserves (SOL-paired curves). */
export async function curvePriceUsd(solUsd) {
  const { decimals } = await getTokenMeta();
  const mint = new PublicKey(tokenCa);
  const info = await getConnection().getAccountInfo(bondingCurvePda(mint));
  const curve = info ? PUMP_SDK.decodeBondingCurveNullable(info) : null;
  if (!curve) throw new Error('no bonding curve');
  if (curve.complete) throw new Error('curve complete');
  if (curve.quoteMint && !isSolLikeQuoteMint(curve.quoteMint)) throw new Error("curve isn't paired with SOL");
  const vTok = bnNum(curve.virtualTokenReserves) / 10 ** decimals;
  const vSol = bnNum(curve.virtualQuoteReserves) / 1e9;
  if (!(vTok > 0) || !(vSol > 0)) throw new Error('empty curve');
  return (vSol / vTok) * solUsd;
}

/** Price from the PumpSwap pool's balances (SOL-paired pools). */
export async function poolPriceUsd(solUsd) {
  const { decimals } = await getTokenMeta();
  const mint = new PublicKey(tokenCa);
  const pool = S.pool ?? (await findPumpPool(mint, null));
  if (!pool) throw new Error('no pool');
  const info = await getConnection().getAccountInfo(new PublicKey(pool.address));
  if (!info) throw new Error('pool gone');
  const p = PUMP_AMM_SDK.decodePool(info);
  if (!isSolLikeQuoteMint(p.quoteMint)) throw new Error("pool isn't paired with SOL");
  const [base, quote] = await Promise.all([
    getConnection().getTokenAccountBalance(p.poolBaseTokenAccount),
    getConnection().getTokenAccountBalance(p.poolQuoteTokenAccount),
  ]);
  const tok = Number(base.value.amount) / 10 ** decimals;
  const sol = Number(quote.value.amount) / 1e9;
  if (!(tok > 0) || !(sol > 0)) throw new Error('empty pool');
  return (sol / tok) * solUsd;
}
