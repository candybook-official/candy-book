import BN from 'bn.js';
import bs58 from 'bs58';
import { Keypair, PublicKey, SystemProgram } from '@solana/web3.js';
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import {
  getBuyTokenAmountFromSolAmount,
  getBuyV3TokenAmountFromQuoteAmount,
  getSellSolAmountFromTokenAmount,
  OnlinePumpSdk,
  PUMP_SDK,
} from '@pump-fun/pump-sdk';
import { OnlinePumpAmmSdk, PUMP_AMM_SDK } from '@pump-fun/pump-sdk/swap';
import { JUP_SOL_MINT, jupiterQuote, jupiterSwapTx } from './jupiter';
import { serverConfig, cluster } from './config';
import {
  buildTransaction,
  getConnection,
  explainTxError,
  simulateTransaction,
  tokenAccountAmount,
  tokenProgramId,
  transferIx,
} from './solana';
import { getPumpPool, getRoute, getTokenMeta, recheckRoute } from './token-market';
import { getPrices } from './price';

/*
 * Buys and sells of $CANDYBOOK for SOL (ported from OF On Chain), built with pump.fun's SDK:
 *  - before graduation: the pump.fun bonding curve (buy_exact_quote_in_v3 / sell_v3, or the v2
 *    instructions for "cashback" coins, which v3 refuses)
 *  - after graduation: the coin's PumpSwap pool
 *  - otherwise, or if a pump trade can't be built: Jupiter
 * Every trade is simulated before the wallet is asked to sign; on the curve the amount the user
 * gets is taken from that simulation and the slippage limit is set from it.
 *
 * DEVNET ONLY: the test token has no market, so buys and sells trade against the treasury at the
 * fixed test price. The treasury co-signs; the user signs and pays the network fee.
 */

export class SwapError extends Error {
  constructor(message, details) {
    super(message);
    this.details = details;
  }
}

const toBN = (v) => new BN(v.toString());
const toBig = (v) => BigInt(v.toString());
const tail = (logs) => logs.slice(-15);
const MIGRATING = 'The token is moving to its new market right now. Try again in a minute.';

async function pickRoute() {
  const route = await getRoute(3);
  if (route === 'curve' || route === 'amm' || route === 'jupiter') return route;
  return 'jupiter';
}

async function simulateOrThrow(tx, addresses, what) {
  let sim;
  try {
    sim = await simulateTransaction(tx, addresses);
  } catch (e) {
    throw new SwapError("Couldn't check the trade with the network. Try again in a moment.", { step: what, rpcError: e.message });
  }
  if (!sim.ok) throw new SwapError(explainTxError(sim.err, sim.logs), { step: what, err: sim.err, logs: tail(sim.logs), unitsConsumed: sim.unitsConsumed });
  return sim;
}

async function withFallback(pump, jup, debug) {
  try {
    return await pump();
  } catch (e) {
    const pumpError = e instanceof SwapError ? { message: e.message, ...e.details } : { message: e.message };
    if (e instanceof SwapError && /enough SOL|enough tokens|Amount too small|Took too long/i.test(e.message)) throw e;
    void recheckRoute().catch(() => undefined);
    try {
      return await jup({ ...debug, pumpError });
    } catch (j) {
      if (e instanceof SwapError && e.message !== MIGRATING) throw new SwapError(e.message, { ...e.details, jupiterError: j.message });
      throw j;
    }
  }
}

// ── Jupiter ──
async function jupiterBuy(user, userAta, mint, lamports, debug) {
  const { slippagePct } = serverConfig();
  let quote;
  try {
    quote = await jupiterQuote(JUP_SOL_MINT, mint, lamports, slippagePct);
  } catch (e) {
    throw new SwapError(MIGRATING, { ...debug, jupiter: e.message });
  }
  const { transaction, feeLamports } = await jupiterSwapTx(quote, user.toBase58()).catch((e) => {
    throw new SwapError("Couldn't prepare the trade. Try again in a moment.", { ...debug, jupiter: e.message });
  });
  const preInfo = await getConnection().getAccountInfo(userAta, 'confirmed');
  const before = tokenAccountAmount(preInfo?.data);
  const sim = await simulateOrThrow(transaction, [userAta.toBase58()], 'buy jupiter').catch((e) => {
    throw new SwapError(e.message, { ...debug, ...e.details });
  });
  const out = tokenAccountAmount(sim.accounts[0]?.data) - before;
  return {
    route: 'jupiter',
    transaction,
    expectedOut: out > 0n ? out : BigInt(quote.outAmount),
    feeLamports,
    debug: { ...debug, route: 'jupiter', quotedOut: quote.outAmount, simulatedOut: out, unitsConsumed: sim.unitsConsumed },
  };
}

async function jupiterSell(user, mint, raw, solOut, debug) {
  const { slippagePct } = serverConfig();
  let quote;
  try {
    quote = await jupiterQuote(mint, JUP_SOL_MINT, raw, slippagePct);
  } catch (e) {
    throw new SwapError(MIGRATING, { ...debug, jupiter: e.message });
  }
  const { transaction, feeLamports } = await jupiterSwapTx(quote, user.toBase58()).catch((e) => {
    throw new SwapError("Couldn't prepare the trade. Try again in a moment.", { ...debug, jupiter: e.message });
  });
  const sim = await simulateOrThrow(transaction, [user.toBase58()], 'sell jupiter').catch((e) => {
    throw new SwapError(e.message, { ...debug, ...e.details });
  });
  const out = solOut(sim, feeLamports);
  return {
    route: 'jupiter',
    transaction,
    expectedOut: out > 0n ? out : BigInt(quote.outAmount),
    feeLamports,
    debug: { ...debug, route: 'jupiter', quotedOut: quote.outAmount, simulatedOut: out, unitsConsumed: sim.unitsConsumed },
  };
}

// ── pump.fun ──
async function pumpBuy(route, conn, mint, user, tokenProgram, userAta, lamports, slippage, computeUnits, debug) {
  if (route === 'curve') {
    const online = new OnlinePumpSdk(conn);
    const [global, feeConfig, st] = await Promise.all([
      online.fetchGlobal(),
      online.fetchFeeConfig(),
      online.fetchBuyState(mint, user, tokenProgram),
    ]);
    if (st.bondingCurve.complete) throw new SwapError(MIGRATING, { ...debug, curveComplete: true });
    const quoteAmount = toBN(lamports);
    const before = st.associatedUserAccountInfo ? tokenAccountAmount(st.associatedUserAccountInfo.data) : 0n;
    debug.cashbackCoin = st.bondingCurve.isCashbackCoin;

    if (st.bondingCurve.isCashbackCoin) {
      const amount = getBuyTokenAmountFromSolAmount({
        global,
        feeConfig,
        mintSupply: st.bondingCurve.tokenTotalSupply,
        bondingCurve: st.bondingCurve,
        amount: quoteAmount,
        quoteMint: st.quoteMint,
        quoteTransferFee: st.quoteTransferFee,
      });
      debug.sdkEstimate = amount.toString();
      if (amount.lten(0)) throw new SwapError('Amount too small to buy any tokens', debug);
      const ixs = await PUMP_SDK.buyV2Instructions({
        global,
        bondingCurveAccountInfo: st.bondingCurveAccountInfo,
        bondingCurve: st.bondingCurve,
        associatedUserAccountInfo: st.associatedUserAccountInfo,
        mint,
        user,
        amount,
        quoteAmount,
        slippage,
        tokenProgram,
        quoteTokenProgram: st.quoteTokenProgram,
      });
      const built = await buildTransaction({ payer: user, instructions: ixs, computeUnits });
      const sim = await simulateOrThrow(built.transaction, [userAta.toBase58()], 'buy v2').catch((e) => {
        throw new SwapError(e.message, { ...debug, ...e.details });
      });
      const out = tokenAccountAmount(sim.accounts[0]?.data) - before;
      return { route, transaction: built.transaction, expectedOut: out > 0n ? out : toBig(amount), feeLamports: built.feeLamports, debug: { ...debug, simulatedOut: out, unitsConsumed: sim.unitsConsumed } };
    }

    // v3: spend exactly `lamports`. Simulate with no minimum to see the real amount, then set the slippage limit from it.
    const sdkEstimate = getBuyV3TokenAmountFromQuoteAmount({
      global,
      feeConfig,
      mintSupply: st.bondingCurve.tokenTotalSupply,
      bondingCurve: st.bondingCurve,
      amount: quoteAmount,
      curveBaseTokenBalance: st.curveBaseTokenBalance,
      quoteTransferFee: st.quoteTransferFee,
    });
    debug.sdkEstimate = sdkEstimate.toString();
    const ixsFor = (minOutBase) =>
      PUMP_SDK.buyExactQuoteInV3Instructions({
        bondingCurve: st.bondingCurve,
        associatedUserAccountInfo: st.associatedUserAccountInfo,
        mint,
        user,
        amount: minOutBase,
        quoteAmount,
        slippage,
        tokenProgram,
        quoteTokenProgram: st.quoteTokenProgram,
      });
    const probe = await buildTransaction({ payer: user, instructions: await ixsFor(new BN(1)), computeUnits });
    const sim = await simulateOrThrow(probe.transaction, [userAta.toBase58()], 'buy probe').catch((e) => {
      throw new SwapError(e.message, { ...debug, ...e.details });
    });
    const out = tokenAccountAmount(sim.accounts[0]?.data) - before;
    debug.simulatedOut = out;
    debug.unitsConsumed = sim.unitsConsumed;
    if (out <= 0n) throw new SwapError('Amount too small to buy any tokens', { ...debug, logs: tail(sim.logs) });
    const built = await buildTransaction({ payer: user, instructions: await ixsFor(toBN(out)), computeUnits });
    return { route, transaction: built.transaction, expectedOut: out, feeLamports: built.feeLamports, debug };
  }

  // PumpSwap pool
  const pool = await getPumpPool();
  if (!pool) throw new SwapError(MIGRATING, { ...debug, pool: null });
  debug.pool = pool.address;
  const amm = new OnlinePumpAmmSdk(conn);
  const state = await amm.swapSolanaState(new PublicKey(pool.address), user);
  const ixs = await PUMP_AMM_SDK.buyQuoteInput(state, toBN(lamports), slippage);
  const built = await buildTransaction({ payer: user, instructions: ixs, computeUnits });
  const preInfo = await conn.getAccountInfo(userAta, 'confirmed');
  const before = tokenAccountAmount(preInfo?.data);
  const sim = await simulateOrThrow(built.transaction, [userAta.toBase58()], 'buy amm').catch((e) => {
    throw new SwapError(e.message, { ...debug, ...e.details });
  });
  const out = tokenAccountAmount(sim.accounts[0]?.data) - before;
  debug.simulatedOut = out;
  debug.unitsConsumed = sim.unitsConsumed;
  return { route, transaction: built.transaction, expectedOut: out > 0n ? out : 0n, feeLamports: built.feeLamports, debug };
}

async function pumpSell(route, conn, mint, user, tokenProgram, raw, slippage, computeUnits, solOut, debug) {
  if (route === 'curve') {
    const online = new OnlinePumpSdk(conn);
    const [global, feeConfig, st] = await Promise.all([
      online.fetchGlobal(),
      online.fetchFeeConfig(),
      online.fetchSellState(mint, user, tokenProgram),
    ]);
    if (st.bondingCurve.complete) throw new SwapError(MIGRATING, { ...debug, curveComplete: true });
    const amount = toBN(raw);
    debug.sdkEstimate = getSellSolAmountFromTokenAmount({
      global,
      feeConfig,
      mintSupply: st.bondingCurve.tokenTotalSupply,
      bondingCurve: st.bondingCurve,
      amount,
      quoteTransferFee: st.quoteTransferFee,
    }).toString();
    debug.cashbackCoin = st.bondingCurve.isCashbackCoin;
    const ixsFor = (minQuote) =>
      st.bondingCurve.isCashbackCoin
        ? PUMP_SDK.sellV2Instructions({
            global,
            bondingCurveAccountInfo: st.bondingCurveAccountInfo,
            bondingCurve: st.bondingCurve,
            mint,
            user,
            amount,
            quoteAmount: minQuote,
            slippage,
            tokenProgram,
            quoteTokenProgram: st.quoteTokenProgram,
          })
        : PUMP_SDK.sellV3Instructions({
            bondingCurve: st.bondingCurve,
            mint,
            user,
            amount,
            quoteAmount: minQuote,
            slippage,
            tokenProgram,
            quoteTokenProgram: st.quoteTokenProgram,
          });
    const probe = await buildTransaction({ payer: user, instructions: await ixsFor(new BN(0)), computeUnits });
    const sim = await simulateOrThrow(probe.transaction, [user.toBase58()], 'sell probe').catch((e) => {
      throw new SwapError(e.message, { ...debug, ...e.details });
    });
    const out = solOut(sim, probe.feeLamports);
    debug.simulatedOut = out;
    debug.unitsConsumed = sim.unitsConsumed;
    if (out <= 0n) throw new SwapError('Amount too small to sell', { ...debug, logs: tail(sim.logs) });
    const built = await buildTransaction({ payer: user, instructions: await ixsFor(toBN(out)), computeUnits });
    return { route, transaction: built.transaction, expectedOut: out, feeLamports: built.feeLamports, debug };
  }

  const pool = await getPumpPool();
  if (!pool) throw new SwapError(MIGRATING, { ...debug, pool: null });
  debug.pool = pool.address;
  const amm = new OnlinePumpAmmSdk(conn);
  const state = await amm.swapSolanaState(new PublicKey(pool.address), user);
  const ixs = await PUMP_AMM_SDK.sellBaseInput(state, toBN(raw), slippage);
  const built = await buildTransaction({ payer: user, instructions: ixs, computeUnits });
  const sim = await simulateOrThrow(built.transaction, [user.toBase58()], 'sell amm').catch((e) => {
    throw new SwapError(e.message, { ...debug, ...e.details });
  });
  const out = solOut(sim, built.feeLamports);
  debug.simulatedOut = out;
  debug.unitsConsumed = sim.unitsConsumed;
  return { route, transaction: built.transaction, expectedOut: out > 0n ? out : 0n, feeLamports: built.feeLamports, debug };
}

// ── devnet treasury trades ──
function treasuryKeypair() {
  const secret = process.env.TREASURY_SECRET_KEY;
  if (!secret) throw new SwapError('TREASURY_SECRET_KEY is not set');
  return Keypair.fromSecretKey(bs58.decode(secret));
}

function assertDevnet() {
  if (cluster === 'mainnet') throw new SwapError('Treasury trades are for devnet only');
}

/** Raw tokens worth `lamports` at the fixed test prices. */
function lamportsToRaw(lamports, prices, decimals) {
  const usd = (Number(lamports) / 1e9) * prices.sol;
  return BigInt(Math.floor((usd / prices.token) * 10 ** decimals));
}
function rawToLamports(raw, prices, decimals) {
  const usd = (Number(raw) / 10 ** decimals) * prices.token;
  return BigInt(Math.floor((usd / prices.sol) * 1e9));
}

async function treasuryBuy(user, lamports, meta, debug) {
  assertDevnet();
  const treasury = treasuryKeypair();
  const prices = await getPrices({ fresh: true });
  const raw = lamportsToRaw(lamports, prices, meta.decimals);
  if (raw <= 0n) throw new SwapError('Amount too small to buy any tokens');
  const mint = new PublicKey(meta.mint);
  const program = tokenProgramId(meta.tokenProgram);
  const userAta = getAssociatedTokenAddressSync(mint, user, true, program);
  const treasuryAta = getAssociatedTokenAddressSync(mint, treasury.publicKey, true, program);
  const ixs = [
    SystemProgram.transfer({ fromPubkey: user, toPubkey: treasury.publicKey, lamports }),
    createAssociatedTokenAccountIdempotentInstruction(user, userAta, user, mint, program),
    await transferIx(treasuryAta, mint, userAta, treasury.publicKey, raw, meta.decimals, program),
  ];
  const built = await buildTransaction({ payer: user, instructions: ixs, computeUnits: 120_000, signers: [treasury] });
  const sim = await simulateOrThrow(built.transaction, [], 'buy treasury').catch((e) => {
    throw new SwapError(e.message, { ...debug, ...e.details });
  });
  return { route: 'treasury', transaction: built.transaction, expectedOut: raw, feeLamports: built.feeLamports, debug: { ...debug, route: 'treasury', unitsConsumed: sim.unitsConsumed } };
}

async function treasurySell(user, raw, meta, debug) {
  assertDevnet();
  const treasury = treasuryKeypair();
  const prices = await getPrices({ fresh: true });
  const lamports = rawToLamports(raw, prices, meta.decimals);
  if (lamports <= 0n) throw new SwapError('Amount too small to sell');
  const treasurySol = BigInt(await getConnection().getBalance(treasury.publicKey, 'confirmed'));
  if (treasurySol < lamports + 1_000_000n) {
    throw new SwapError('The devnet treasury is out of SOL. Send it some devnet SOL from the faucet.', { treasury: treasury.publicKey.toBase58() });
  }
  const mint = new PublicKey(meta.mint);
  const program = tokenProgramId(meta.tokenProgram);
  const userAta = getAssociatedTokenAddressSync(mint, user, true, program);
  const treasuryAta = getAssociatedTokenAddressSync(mint, treasury.publicKey, true, program);
  const ixs = [
    await transferIx(userAta, mint, treasuryAta, user, raw, meta.decimals, program),
    SystemProgram.transfer({ fromPubkey: treasury.publicKey, toPubkey: user, lamports }),
  ];
  const built = await buildTransaction({ payer: user, instructions: ixs, computeUnits: 80_000, signers: [treasury] });
  const sim = await simulateOrThrow(built.transaction, [], 'sell treasury').catch((e) => {
    throw new SwapError(e.message, { ...debug, ...e.details });
  });
  return { route: 'treasury', transaction: built.transaction, expectedOut: lamports, feeLamports: built.feeLamports, debug: { ...debug, route: 'treasury', unitsConsumed: sim.unitsConsumed } };
}

// ── public ──
/** Spend `lamports` SOL on the token. */
export async function buildBuy(userAddress, lamports) {
  if (lamports <= 0n) throw new SwapError('Amount too small');
  const meta = await getTokenMeta();
  const user = new PublicKey(userAddress);
  const debug = { mint: meta.mint, tokenProgram: meta.tokenProgram, decimals: meta.decimals, lamports };
  if (serverConfig().tradeMode === 'treasury') return treasuryBuy(user, lamports, meta, debug);

  const route = await pickRoute();
  const mint = new PublicKey(meta.mint);
  const tokenProgram = new PublicKey(meta.tokenProgram);
  const userAta = getAssociatedTokenAddressSync(mint, user, true, tokenProgram);
  const slippage = serverConfig().slippagePct;
  const conn = getConnection();
  const computeUnits = route === 'curve' ? 300_000 : 400_000;
  debug.route = route;
  const viaJupiter = (d) => jupiterBuy(user, userAta, meta.mint, lamports, d);
  if (route === 'jupiter') return viaJupiter(debug);
  return withFallback(
    () => pumpBuy(route, conn, mint, user, tokenProgram, userAta, lamports, slippage, computeUnits, debug),
    viaJupiter,
    debug
  );
}

/** Sell `raw` tokens for SOL. */
export async function buildSell(userAddress, raw) {
  if (raw <= 0n) throw new SwapError('Amount too small');
  const meta = await getTokenMeta();
  const user = new PublicKey(userAddress);
  const debug = { mint: meta.mint, tokenProgram: meta.tokenProgram, decimals: meta.decimals, raw };
  if (serverConfig().tradeMode === 'treasury') return treasurySell(user, raw, meta, debug);

  const route = await pickRoute();
  const mint = new PublicKey(meta.mint);
  const tokenProgram = new PublicKey(meta.tokenProgram);
  const slippage = serverConfig().slippagePct;
  const conn = getConnection();
  const computeUnits = route === 'curve' ? 300_000 : 400_000;
  debug.route = route;
  const solBefore = BigInt(await conn.getBalance(user, 'confirmed'));
  // SOL the user ends up with in a simulation, adding back the network fee they pay
  const solOut = (sim, feeLamports) => BigInt(sim.accounts[0]?.lamports ?? 0) - solBefore + BigInt(feeLamports);
  const viaJupiter = (d) => jupiterSell(user, meta.mint, raw, solOut, d);
  if (route === 'jupiter') return viaJupiter(debug);
  return withFallback(
    () => pumpSell(route, conn, mint, user, tokenProgram, raw, slippage, computeUnits, solOut, debug),
    viaJupiter,
    debug
  );
}
