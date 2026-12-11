import { randomUUID } from 'node:crypto';
import { Keypair, PublicKey } from '@solana/web3.js';
import { createBurnCheckedInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { createNoopSigner, none, publicKey, some } from '@metaplex-foundation/umi';
import { toWeb3JsInstruction } from '@metaplex-foundation/umi-web3js-adapters';
import { mintV1 } from '@metaplex-foundation/mpl-core-candy-machine';
import { query } from './db';
import { nftCard } from './nft-card';
import { getPrices } from './price';
import { getTokenMeta } from './token-market';
import { quoteFee } from './fees';
import { splitFee } from './fee-math.mjs';
import { centsToRaw, formatTokens } from './token-math.mjs';
import { deployerKeypair, escrowKeypair, serverSignerKeypair, treasuryPublicKey } from './keys';
import { freePick, itemTaken, pickItem, randomItemFor, serverPicks } from './items';
import * as legacy from './standards/legacy';
import * as compressed from './standards/compressed';
import * as coreDirect from './standards/core';
import { getUmi, umiSigner } from './umi';
import { holdsCollection } from './das';
import {
  buildTransaction,
  explainTxError,
  findByReference,
  getConnection,
  getLamports,
  getTokenBalance,
  getTokenRaw,
  isWalletAddress,
  sendSignedTransaction,
  simulateTransaction,
  tokenProgramId,
  transferIx,
} from './solana';
import { allowlistEntry, getCollection, getPayouts, getPhases, phaseState } from './collections';
import { messageHash } from './tx-verify';
import { txLog } from './tx-log';
import { splitByPct } from './mint-split.mjs';
import { curveIndex, curveNextCents, poolPublicKey } from './pool';
import { curvePriceCents, poolShare } from './curve.mjs';

/*
 * One mint = one transaction the server builds and co-signs:
 *   1. the phase's price in $CANDYBOOK, buyer -> payout wallets (minus the referral reward, if any)
 *   2. platform fee (2.5%, or 1.5% for holders: checked live, right now), half treasury, half burned
 *   3. Candy Guard mint (third-party signer = our server, so mints only happen through this flow)
 * Phase rules (time, price, allowlist, holder gates, per-phase and per-wallet limits) are checked here
 * before the server signs. The buyer signs as payer: NFT rent and the network fee are theirs.
 */

export class MintError extends Error {}

export { splitByPct };

// SOL the buyer needs for rent + fees: Core NFT ~0.003, Legacy NFT ~0.012 (+ token account), compressed ~0.
const MIN_SOL = { core: 8_000_000n, legacy: 20_000_000n, compressed: 2_000_000n };
const PENDING_MS = 3 * 60_000;

function guardError(err, logs) {
  const text = `${typeof err === 'string' ? err : JSON.stringify(err)} ${logs.join(' ')}`;
  if (/MintLimitReached|mint limit/i.test(text)) return "You've reached this collection's mint limit per wallet.";
  if (/CandyMachineEmpty|NotEnoughItems|sold out/i.test(text)) return 'Sold out.';
  if (/AfterEndDate|MintEnded/i.test(text)) return 'This mint has ended.';
  if (/MintNotLive|start date/i.test(text)) return "This mint hasn't started yet.";
  // Legacy collections launched before the collection-NFT fix can't mint; they need relaunching.
  if (/Unexpected variant index/i.test(text)) return "This collection was launched with an older setup that can't mint. The creator needs to close it and launch it again.";
  return explainTxError(err, logs);
}

/** Confirmed + recent pending mints, overall / per phase / per wallet. */
async function counts(collectionId, phaseIdx, wallet) {
  const since = new Date(Date.now() - PENDING_MS);
  // A pending mint the buyer cancelled in their wallet (released) no longer counts.
  const live = `(status = 'CONFIRMED' OR (status = 'PENDING' AND released = 0 AND created_at > ?))`;
  const [r] = await query(
    `SELECT
       SUM(status = 'CONFIRMED') AS confirmed,
       SUM(${live}) AS active,
       SUM(${live} AND phase_idx = ?) AS phase_all,
       SUM(${live} AND phase_idx = ? AND wallet = ?) AS phase_mine,
       SUM(${live} AND wallet = ? AND kind = 'mint') AS mine
     FROM mints WHERE collection_id = ?`,
    [since, since, phaseIdx, since, phaseIdx, wallet, since, wallet, collectionId]
  );
  const n = (k) => Number(r[k] ?? 0);
  return { confirmed: n('confirmed'), active: n('active'), phaseAll: n('phase_all'), phaseMine: n('phase_mine'), mine: n('mine') };
}

/** Can this wallet mint in this phase right now? Returns { ok, reason, limit }. */
export async function checkEligibility(c, phase, wallet, prices) {
  if (phase.gate === 'allowlist') {
    const entry = await allowlistEntry(c.id, phase.idx, wallet);
    if (!entry) return { ok: false, reason: "Your wallet isn't on this phase's allowlist." };
    return { ok: true, limit: entry.limit ?? phase.wallet_limit };
  }
  if (phase.gate === 'nft') {
    if (!(await holdsCollection(wallet, phase.gate_collection))) return { ok: false, reason: 'This phase is for holders of a specific NFT collection.' };
  }
  if (phase.gate === 'token') {
    const meta = await getTokenMeta();
    const bal = await getTokenBalance(new PublicKey(wallet), new PublicKey(meta.mint));
    const usd = bal.ui * (prices?.token ?? (await getPrices()).token);
    if (usd + 1e-9 < phase.gate_min_usd) return { ok: false, reason: `This phase is for wallets holding at least $${phase.gate_min_usd} of $${meta.symbol}.` };
  }
  return { ok: true, limit: phase.wallet_limit };
}

/**
 * Builds a mint transaction for the signed-in wallet. Returns { id, transaction, summary } or { needTopUp }.
 * pickIdx: the item the buyer chose (collections where buyers pick); otherwise a random one.
 * opts.randomIdx: for a multi-mint, the random item already drawn for this one (server-handed items only).
 */
export async function prepareMint(user, collectionId, phaseIdx, ref, pickIdx = null, opts = {}) {
  const c = await getCollection(collectionId);
  if (!c || c.status !== 'LIVE') throw new MintError(c?.status === 'ENDING' || c?.status === 'CLOSED' ? 'This mint has ended.' : 'This collection is not live yet.');
  if (c.suspended) throw new MintError('Minting is paused: Candybook suspended this collection.');
  const wallet = user.wallet_address;
  if (!isWalletAddress(wallet)) throw new MintError('Sign in with a Solana wallet first');
  const phases = await getPhases(c.id);
  const phase = phases.find((p) => p.idx === Number(phaseIdx)) ?? (phases.length === 1 ? phases[0] : null);
  if (!phase) throw new MintError('Pick a mint phase');
  const state = phaseState(phase);
  if (state === 'upcoming') throw new MintError(`${phase.name} hasn't started yet.`);
  if (state === 'ended') throw new MintError(`${phase.name} has ended.`);

  const [meta, prices] = await Promise.all([getTokenMeta(), getPrices({ fresh: true })]);
  const elig = await checkEligibility(c, phase, wallet, prices);
  if (!elig.ok) throw new MintError(elig.reason);
  const n = await counts(c.id, phase.idx, wallet);
  if (n.confirmed >= c.supply) throw new MintError('Sold out.');
  if (n.active >= c.supply) throw new MintError('The last items are being minted right now. Try again in a minute.');
  if (phase.supply_cap && n.phaseAll >= phase.supply_cap) throw new MintError(`${phase.name} is sold out.`);
  if (elig.limit && n.phaseMine >= elig.limit) throw new MintError(`You've reached the limit of ${elig.limit} in ${phase.name}.`);
  if (c.per_wallet_limit && n.mine >= c.per_wallet_limit) throw new MintError(`You've reached the limit of ${c.per_wallet_limit} per wallet.`);

  const buyer = new PublicKey(wallet);
  const mint = new PublicKey(meta.mint);
  const program = tokenProgramId(meta.tokenProgram);
  // Bonding curve: the price comes from how many are in circulation; half of it goes to the pool.
  const curve = c.pricing === 'curve';
  const priceCents = curve ? await curveNextCents(c) : phase.price_cents;
  const priceRaw = priceCents > 0 ? centsToRaw(priceCents, prices.token, meta.decimals) : 0n;
  const poolRaw = curve ? poolShare(priceRaw) : 0n;
  const fee = await quoteFee(buyer); // live holder check, every mint
  const split = splitFee(priceRaw, fee.feeBps);
  const totalRaw = priceRaw + split.fee;

  // Referral: a share of the price (from the creator's side) to whoever shared the link.
  let referrer = null;
  let referralRaw = 0n;
  if (ref && c.referral_bps > 0 && priceRaw > 0n && isWalletAddress(ref) && ref !== wallet && ref !== c.creator_wallet) {
    const refAta = getAssociatedTokenAddressSync(mint, new PublicKey(ref), true, program);
    if (await getConnection().getAccountInfo(refAta, 'confirmed')) {
      referrer = ref;
      referralRaw = (priceRaw * BigInt(c.referral_bps)) / 10000n;
      // On a curve the referral comes out of the creator's half.
      if (curve && referralRaw > priceRaw - poolRaw) referralRaw = priceRaw - poolRaw;
    }
  }

  if (totalRaw > 0n) {
    const bal = await getTokenRaw(wallet, meta.mint, meta.tokenProgram);
    if (bal < totalRaw) {
      const shortUsd = (Number(totalRaw - bal) / 10 ** meta.decimals) * prices.token;
      return { needTopUp: { cents: Math.max(100, Math.ceil(shortUsd * 100) + 1) } };
    }
  }
  const std = c.standard ?? 'core';
  if ((await getLamports(wallet)) < MIN_SOL[std]) throw new MintError(`Add a little SOL (about ${std === 'legacy' ? '0.02' : '0.01'}) for the NFT rent and network fee first.`);

  const buyerAta = getAssociatedTokenAddressSync(mint, buyer, true, program);
  const ixs = [];
  if (poolRaw > 0n) {
    ixs.push(await transferIx(buyerAta, mint, getAssociatedTokenAddressSync(mint, poolPublicKey(), true, program), buyer, poolRaw, meta.decimals, program));
  }
  // The creator's share: straight to their payout wallets, or into escrow for a Protected launch.
  const creatorRaw = priceRaw - poolRaw - referralRaw;
  const escrowRaw = c.escrow ? creatorRaw : 0n;
  if (escrowRaw > 0n) {
    ixs.push(await transferIx(buyerAta, mint, getAssociatedTokenAddressSync(mint, escrowKeypair().publicKey, true, program), buyer, escrowRaw, meta.decimals, program));
  } else {
    for (const part of splitByPct(creatorRaw, await getPayouts(c))) {
      const ata = getAssociatedTokenAddressSync(mint, new PublicKey(part.wallet), true, program);
      ixs.push(await transferIx(buyerAta, mint, ata, buyer, part.raw, meta.decimals, program));
    }
  }
  if (referralRaw > 0n) {
    ixs.push(await transferIx(buyerAta, mint, getAssociatedTokenAddressSync(mint, new PublicKey(referrer), true, program), buyer, referralRaw, meta.decimals, program));
  }
  if (split.treasury > 0n) {
    ixs.push(await transferIx(buyerAta, mint, getAssociatedTokenAddressSync(mint, treasuryPublicKey(), true, program), buyer, split.treasury, meta.decimals, program));
  }
  if (split.burn > 0n) ixs.push(createBurnCheckedInstruction(buyerAta, mint, buyer, split.burn, meta.decimals, [], program));

  const umi = getUmi();
  const signerKp = serverSignerKeypair();
  const buyerSigner = createNoopSigner(publicKey(wallet));
  const grouped = Number(c.guard_version) >= 2;
  let signers;
  let assetAddress = '';
  let itemIdx = null;
  let lookupTables = [];
  let computeUnits = 380_000;
  let item = null;
  if (serverPicks(c)) {
    // No Candy Machine: the server hands out the picked (or a random) unminted item.
    const want = c.mint_mode === 'pick' && Number.isInteger(pickIdx) ? pickIdx : null;
    item =
      want != null
        ? await pickItem(c.id, want)
        : Number.isInteger(opts.randomIdx)
          ? await pickItem(c.id, opts.randomIdx, wallet)
          : await randomItemFor(c.id, wallet);
    if (!item) throw new MintError(want != null ? 'That one was just minted or is being minted. Pick another.' : 'The last items are being minted right now. Try again in a minute.');
    itemIdx = item.idx;
  }
  if (std === 'compressed') {
    // Co-signed by the server as tree + collection authority.
    ixs.push(
      ...compressed
        .mintBuilder(c, { owner: wallet, payer: buyerSigner, name: item.name, uri: item.uri, payouts: await getPayouts(c) })
        .getInstructions()
        .map(toWeb3JsInstruction)
    );
    signers = [deployerKeypair()];
    computeUnits = 300_000;
    if (c.lookup_table) {
      const lut = (await getConnection().getAddressLookupTable(new PublicKey(c.lookup_table))).value;
      if (lut) lookupTables = [lut];
    }
  } else if (std === 'legacy') {
    const nftMintKp = Keypair.generate();
    assetAddress = nftMintKp.publicKey.toBase58();
    ixs.push(
      ...legacy
        .buyerMint(c, { nftMint: umiSigner(nftMintKp), buyer: buyerSigner, serverSigner: umiSigner(signerKp), group: 'pub', withLimit: Boolean(c.per_wallet_limit) })
        .getInstructions()
        .map(toWeb3JsInstruction)
    );
    signers = [nftMintKp, signerKp];
    if (c.lookup_table) {
      const lut = (await getConnection().getAddressLookupTable(new PublicKey(c.lookup_table))).value;
      if (lut) lookupTables = [lut];
    }
    computeUnits = 450_000;
  } else if (item) {
    // Core, buyer picks: minted straight into the collection, co-signed as collection authority.
    const assetKp = Keypair.generate();
    assetAddress = assetKp.publicKey.toBase58();
    ixs.push(
      ...coreDirect
        .directMint(c, { asset: umiSigner(assetKp), owner: wallet, payer: buyerSigner, name: item.name, uri: item.uri })
        .getInstructions()
        .map(toWeb3JsInstruction)
    );
    signers = [assetKp, deployerKeypair()];
    computeUnits = 250_000;
  } else {
    const assetKp = Keypair.generate();
    assetAddress = assetKp.publicKey.toBase58();
    ixs.push(
      ...mintV1(umi, {
        candyMachine: publicKey(c.candy_machine),
        candyGuard: publicKey(c.candy_guard),
        collection: publicKey(c.collection_address),
        asset: umiSigner(assetKp),
        payer: buyerSigner,
        minter: buyerSigner,
        ...(grouped ? { group: some('pub') } : {}),
        mintArgs: {
          thirdPartySigner: some({ signer: umiSigner(signerKp) }),
          mintLimit: c.per_wallet_limit ? some({ id: 1 }) : none(),
        },
      })
        .getInstructions()
        .map(toWeb3JsInstruction)
    );
    signers = [assetKp, signerKp];
  }

  let built;
  try {
    built = await buildTransaction({ payer: buyer, instructions: ixs, computeUnits, signers, lookupTables, reference: true });
  } catch (e) {
    await txLog({ userId: user.id, kind: 'MINT', refId: c.id, stage: 'prepare', ok: false, message: e.message, details: { stack: String(e.stack).slice(0, 1500) } });
    throw new MintError("Couldn't build the mint transaction. Try again.");
  }
  const sim = await simulateTransaction(built.transaction);
  if (!sim.ok) {
    const msg = guardError(sim.err, sim.logs);
    await txLog({ userId: user.id, kind: 'MINT', refId: c.id, stage: 'simulate', ok: false, message: msg, details: { err: sim.err, logs: sim.logs.slice(-20) } });
    throw new MintError(msg);
  }

  const id = randomUUID();
  await query(
    `INSERT INTO mints (id, collection_id, user_id, wallet, asset, usd_cents, price_raw, fee_bps, fee_raw, fee_treasury_raw, fee_burn_raw,
       holder, message_hash, phase_idx, referrer, referral_raw, item_idx, pool_raw, escrow_raw, random_pick, reference)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, c.id, user.id, wallet, assetAddress, priceCents, priceRaw.toString(), fee.feeBps, split.fee.toString(), split.treasury.toString(), split.burn.toString(), fee.holder ? 1 : 0, messageHash(built.transaction), phase.idx, referrer, referralRaw.toString(), itemIdx, poolRaw.toString(), escrowRaw.toString(), item && !(c.mint_mode === 'pick' && Number.isInteger(pickIdx)) ? 1 : 0, built.reference]
  );
  await txLog({ userId: user.id, kind: 'MINT', refId: id, stage: 'prepare', ok: true, message: `Mint prepared (${c.name}, ${phase.name})`, details: { priceRaw, feeBps: fee.feeBps, holder: fee.holder, referrer, unitsConsumed: sim.unitsConsumed } });
  const sym = `$${meta.symbol}`;
  // Only name the NFT when the buyer chose it; a random one stays a surprise until it's minted.
  const picked = Boolean(item && c.mint_mode === 'pick' && Number.isInteger(pickIdx));
  const usd = (priceCents + Math.round((priceCents * fee.feeBps) / 10000)) / 100;
  return {
    id,
    transaction: built.transaction,
    asset: assetAddress || null,
    summary:
      totalRaw > 0n
        ? `Mint ${picked ? item.name : `1 ${c.name}`} (${phase.name}) for ${formatTokens(priceRaw, meta.decimals, 2)} ${sym} + ${fee.feeBps / 100}% fee (${formatTokens(split.fee, meta.decimals, 2)} ${sym})${fee.holder ? ' (holder rate)' : ''} ≈ $${usd.toFixed(2)}`
        : `Mint ${picked ? item.name : `1 ${c.name}`} (${phase.name}) for free`,
    feeBps: fee.feeBps,
    holder: fee.holder,
  };
}

// ── Mint sweep (collections where buyers pick) ──

const MINT_SWEEP_MAX = 25; // mints prepared at once (one wallet approval per group)

/** The collection and live phase a mint sweep runs in (only where buyers pick their NFT). */
async function sweepTarget(collectionId, phaseIdx) {
  const c = await getCollection(String(collectionId ?? ''));
  if (!c || c.status !== 'LIVE') throw new MintError('This collection is not minting right now.');
  if (c.suspended) throw new MintError('Minting is paused: Candybook suspended this collection.');
  if (c.mint_mode !== 'pick' || !serverPicks(c)) throw new MintError('Sweeping the mint is for collections where buyers pick their NFT.');
  const phases = await getPhases(c.id);
  const live = phases.filter((p) => phaseState(p) === 'live');
  const phase = live.find((p) => p.idx === Number(phaseIdx)) ?? live[0];
  if (!phase) throw new MintError('No mint phase is live right now.');
  return { c, phase };
}

/** USD cents (before the fee) of minting n now: the phase price, or the curve price stepping up each time. */
async function mintCostCents(c, phase, n) {
  if (c.pricing !== 'curve') return phase.price_cents * n;
  const idx = await curveIndex(c.id);
  let total = 0;
  for (let i = 0; i < n; i++) total += curvePriceCents(c.curve_start_cents, c.curve_step_bps, idx + i);
  return total;
}

/** What a mint sweep would take (for the sweep dialog): { matches, count, totalUsd }. */
export async function mintSweepPreview(collectionId, { phase, ...opts } = {}) {
  const { c, phase: p } = await sweepTarget(collectionId, phase);
  const { PREVIEW_MAX } = await import('./market');
  const { rows, matches } = await freePick(c.id, opts, PREVIEW_MAX);
  return { matches, count: rows.length, totalUsd: rows.length ? (await mintCostCents(c, p, rows.length)) / 100 : 0, phase: p.idx };
}

/**
 * Mint several unminted NFTs at once (up to 25 per call): random, rarest or in order, optionally only with certain
 * traits. Each is its own transaction (same price, fee, referral and limits as minting one by one).
 * Returns { batch: [{ id, transaction, summary }], skipped } or { needTopUp }.
 */
export async function prepareMintSweep(user, collectionId, phaseIdx, ref, opts = {}) {
  const wallet = user.wallet_address;
  if (!isWalletAddress(wallet)) throw new MintError('Sign in with a Solana wallet first');
  const { c, phase } = await sweepTarget(collectionId, phaseIdx);
  const { rows } = await freePick(c.id, opts, MINT_SWEEP_MAX);
  if (!rows.length) throw new MintError('No unminted NFTs match those choices right now.');
  const short = await batchFunds(c, phase, wallet, rows.length);
  if (short) return short;
  return runBatch(rows.length, (i) => prepareMint(user, c.id, phase.idx, ref, rows[i].idx));
}

/**
 * Checks a wallet can pay for `count` mints at once (tokens for all of them at the stepping price, plus
 * SOL for the rent and fees) before anything is held. Returns { needTopUp } if tokens are short, null if
 * fine; throws if SOL is short.
 */
async function batchFunds(c, phase, wallet, count) {
  const cents = await mintCostCents(c, phase, count);
  if (cents > 0) {
    const [meta, prices] = await Promise.all([getTokenMeta(), getPrices({ fresh: true })]);
    const fee = await quoteFee(new PublicKey(wallet));
    const raw = centsToRaw(cents, prices.token, meta.decimals);
    const need = raw + splitFee(raw, fee.feeBps).fee;
    const bal = await getTokenRaw(wallet, meta.mint, meta.tokenProgram);
    if (bal < need) {
      const shortUsd = (Number(need - bal) / 10 ** meta.decimals) * prices.token;
      return { needTopUp: { cents: Math.max(100, Math.ceil(shortUsd * 100) + 1) } };
    }
  }
  const std = c.standard ?? 'core';
  const solNeed = MIN_SOL[std] * BigInt(count);
  if ((await getLamports(wallet)) < solNeed) {
    throw new MintError(`Add a little SOL first: about ${(Number(solNeed) / 1e9).toFixed(3)} SOL covers the rent and network fees for ${count} mints.`);
  }
  return null;
}

/**
 * Prepares `count` mints, one transaction each (`one(i)` prepares the i-th). Stops at a limit, sold out
 * or the end of the phase. Returns { batch, skipped } or { needTopUp }.
 */
async function runBatch(count, one) {
  const batch = [];
  const skipped = [];
  for (let i = 0; i < count; i++) {
    try {
      const t = await one(i);
      if (t?.needTopUp) {
        if (!batch.length) return { needTopUp: t.needTopUp };
        skipped.push('Not enough tokens left for the rest');
        break;
      }
      batch.push({ id: t.id, transaction: t.transaction, summary: t.summary, asset: t.asset });
    } catch (e) {
      if (!(e instanceof MintError)) throw e;
      if (!skipped.includes(e.message)) skipped.push(e.message);
      // A limit or sold-out stops the rest too.
      if (/limit|sold out|ended|paused/i.test(e.message)) break;
    }
  }
  if (!batch.length) throw new MintError(skipped[0] ?? 'Nothing could be prepared');
  return { batch, skipped };
}

/**
 * Mint several random NFTs at once (up to 25 per call), in any collection: random mints, or a random pick where
 * buyers pick. Each is its own transaction at the price it would have one by one (on a curve each one
 * steps up), with the same fee, referral and limits. Returns { batch, skipped } or { needTopUp }.
 */
export async function prepareMintBatch(user, collectionId, phaseIdx, ref, count) {
  const wallet = user.wallet_address;
  if (!isWalletAddress(wallet)) throw new MintError('Sign in with a Solana wallet first');
  const c = await getCollection(String(collectionId ?? ''));
  if (!c || c.status !== 'LIVE') throw new MintError('This collection is not minting right now.');
  if (c.suspended) throw new MintError('Minting is paused: Candybook suspended this collection.');
  const phases = await getPhases(c.id);
  const phase = phases.find((p) => p.idx === Number(phaseIdx) && phaseState(p) === 'live');
  if (!phase) throw new MintError('That mint phase is not live right now.');
  const n = Math.min(MINT_SWEEP_MAX, Math.max(1, Math.round(Number(count) || 1)));
  if (n === 1) {
    const t = await prepareMint(user, c.id, phase.idx, ref);
    return t?.needTopUp ? t : { batch: [{ id: t.id, transaction: t.transaction, summary: t.summary, asset: t.asset }], skipped: [] };
  }
  // Server-handed items: draw them now so each mint gets a different one. The first is the wallet's
  // usual random item (the same one it was offered before, so re-trying can't fish for a rare one).
  let idxs = null;
  if (serverPicks(c)) {
    const first = await randomItemFor(c.id, wallet);
    if (!first) throw new MintError('The last items are being minted right now. Try again in a minute.');
    const { rows } = await freePick(c.id, { count: n, sort: 'random' }, MINT_SWEEP_MAX);
    idxs = [first.idx, ...rows.map((r) => r.idx).filter((i) => i !== first.idx)].slice(0, n);
  }
  const total = idxs ? idxs.length : n;
  const short = await batchFunds(c, phase, wallet, total);
  if (short) return short;
  return runBatch(total, (i) => prepareMint(user, c.id, phase.idx, ref, null, idxs ? { randomIdx: idxs[i] } : {}));
}

/** Books a mint that landed on chain (once, whoever gets here first: the site or the worker). */
async function confirmMint(m, signature) {
  const r = await query("UPDATE mints SET status = 'CONFIRMED', signature = ?, confirmed_at = NOW() WHERE id = ? AND status = 'PENDING'", [signature, m.id]);
  if (!r.affectedRows) return false;
  if (!m.asset) {
    // Compressed: the NFT's id is only known once the mint lands.
    for (let i = 0; i < 6 && !m.asset; i++) {
      m.asset = await compressed.assetIdFromMint(signature).catch(() => '');
      if (!m.asset) await new Promise((res) => setTimeout(res, 1500));
    }
    if (m.asset) await query('UPDATE mints SET asset = ? WHERE id = ?', [m.asset, m.id]);
  }
  await query('UPDATE collections SET minted = minted + 1, escrow_raw = escrow_raw + ? WHERE id = ?', [m.escrow_raw ?? 0, m.collection_id]);
  // Bonding curve: the pool's half of this mint becomes a pool row (what selling it back pays).
  if (BigInt(m.pool_raw ?? 0) > 0n) {
    await query("INSERT IGNORE INTO pool_steps (collection_id, pool_raw, source, source_id) VALUES (?, ?, 'mint', ?)", [m.collection_id, m.pool_raw, m.id]);
  }
  await query("UPDATE collections SET status = 'ENDING', ended_reason = 'sold_out', attempts = 0, retry_at = NULL WHERE id = ? AND status = 'LIVE' AND minted >= supply", [m.collection_id]);
  if (BigInt(m.fee_raw) > 0n) {
    await query(
      `INSERT IGNORE INTO fee_ledger (tx_signature, kind, payer_wallet, gross_raw, fee_bps, fee_raw, treasury_raw, burn_raw, holder)
       VALUES (?, 'mint', ?, ?, ?, ?, ?, ?, ?)`,
      [signature, m.wallet, m.price_raw, m.fee_bps, m.fee_raw, m.fee_treasury_raw, m.fee_burn_raw, m.holder]
    );
  }
  await txLog({ userId: m.user_id, kind: 'MINT', refId: m.id, stage: 'confirm', ok: true, message: `Minted ${m.asset}`, details: { signature } });
  import('./notifications').then((n) => n.onMint(m)).catch(() => undefined);
  return true;
}

/** Fails a prepared mint (only while it's still pending, so a booked one is never undone). */
async function failMint(id, msg) {
  await query("UPDATE mints SET status = 'FAILED', error = ? WHERE id = ? AND status = 'PENDING'", [String(msg).slice(0, 1000), id]);
}

// The server co-signed every prepared mint, so it could land until its blockhash runs out (about a
// minute) even if it never comes back through the site. Mints still pending after this are looked up.
const STALE_SECONDS = 150;

/** Worker: book mints that landed without coming back through the site; drop the rest. */
export async function settleStaleMints() {
  const rows = await query(
    `SELECT * FROM mints WHERE status = 'PENDING' AND created_at < UTC_TIMESTAMP() - INTERVAL ${STALE_SECONDS} SECOND ORDER BY created_at LIMIT 10`
  );
  const conn = getConnection();
  for (const m of rows) {
    try {
      let signature = null;
      if (m.reference) {
        signature = (await findByReference(m.reference))?.signature ?? null;
      } else if (m.asset && (await conn.getAccountInfo(new PublicKey(m.asset), 'confirmed'))) {
        // No reference (it didn't fit): the NFT exists, so the mint went through.
        signature = (await conn.getSignaturesForAddress(new PublicKey(m.asset), { limit: 1 }, 'confirmed'))[0]?.signature ?? 'unknown';
      }
      if (signature) await confirmMint(m, signature);
      else await failMint(m.id, 'Not sent');
    } catch {
      // RPC trouble: next time
    }
  }
  return rows.length > 0;
}

/** `card`: also return the minted NFT's name and picture (for the site's celebration). */
export async function submitMint(user, id, signed, { card = false } = {}) {
  const [m] = await query('SELECT * FROM mints WHERE id = ? AND user_id = ?', [id, user.id]);
  if (!m) throw new MintError('Not found');
  if (m.status !== 'PENDING') throw new MintError(m.status === 'CONFIRMED' ? 'Already minted' : m.error ?? 'This one failed, start again');
  if (Date.now() - new Date(m.created_at).getTime() > PENDING_MS) {
    await failMint(id, 'Expired');
    throw new MintError('That took too long. Start again.');
  }
  let hash;
  try {
    hash = messageHash(signed);
  } catch {
    throw new MintError('Invalid signed transaction');
  }
  if (hash !== m.message_hash) throw new MintError("That transaction doesn't match the one we prepared");
  if (m.item_idx != null && (await itemTaken(m.collection_id, m.item_idx, id))) {
    await failMint(id, 'Item already minted');
    throw new MintError('Someone minted that one a moment before you. Pick another and press Mint again.');
  }
  let signature;
  try {
    signature = await sendSignedTransaction(signed, m.wallet);
  } catch (e) {
    await failMint(id, e.message);
    await txLog({ userId: user.id, kind: 'MINT', refId: id, stage: 'send', ok: false, message: e.message, details: { raw: e.raw, logs: e.logs?.slice?.(-20) } });
    throw new MintError(guardError(e.message, e.logs ?? []));
  }
  await confirmMint(m, signature);
  const [done] = await query('SELECT asset FROM mints WHERE id = ?', [id]);
  const asset = done?.asset || m.asset;
  if (!card) return { signature, asset };
  return { signature, asset, nft: await nftCard(m.collection_id, asset, { itemIdx: m.item_idx == null ? null : Number(m.item_idx) }) };
}

/** For the mint page: each live/upcoming phase and whether the signed-in wallet can mint in it. */
export async function eligibilityFor(user, collectionId) {
  const c = await getCollection(collectionId);
  if (!c) throw new MintError('Not found');
  const wallet = user.wallet_address;
  const phases = await getPhases(c.id);
  const prices = await getPrices();
  const out = [];
  for (const p of phases) {
    if (phaseState(p) === 'ended') continue;
    try {
      const e = await checkEligibility(c, p, wallet, prices);
      const n = await counts(c.id, p.idx, wallet);
      out.push({ idx: p.idx, ok: e.ok, reason: e.reason ?? null, limit: e.limit ?? null, minted: n.phaseMine });
    } catch (err) {
      out.push({ idx: p.idx, ok: false, reason: err.message, limit: null, minted: 0 });
    }
  }
  return out;
}
