import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
  LAMPORTS_PER_SOL,
} from '@solana/web3.js';
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  createTransferCheckedWithTransferHookInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token';
import bs58 from 'bs58';
import { serverConfig } from './config';

// Transaction helpers ported from OF On Chain (tested there with real money).

// ── RPC requests ──
// Every RPC call from the server (web3.js and Metaplex Umi) goes through rpcFetch: at most RPC_MAX_INFLIGHT
// requests at once, and a rate limit (429) or a busy / unreachable node is retried with a growing wait
// (honouring Retry-After) for up to about a minute, instead of failing a launch step after a few seconds.

const RPC_MAX_INFLIGHT = Number(process.env.RPC_MAX_INFLIGHT || 6);
const RPC_RETRIES = 8;
const RETRY_STATUS = new Set([429, 502, 503, 504]);
const rpcQueue = (globalThis.__cbRpcQueue ??= { active: 0, waiting: [] });

async function rpcSlot() {
  if (rpcQueue.active < RPC_MAX_INFLIGHT) {
    rpcQueue.active += 1;
    return;
  }
  await new Promise((resolve) => rpcQueue.waiting.push(resolve));
}

function rpcRelease() {
  const next = rpcQueue.waiting.shift();
  if (next) next(); // hand the slot straight to the next request
  else rpcQueue.active -= 1;
}

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

function retryDelay(attempt, res) {
  const after = Number(res?.headers?.get?.('retry-after'));
  if (after > 0) return Math.min(after * 1000, 20_000);
  return Math.min(500 * 2 ** attempt, 12_000) + Math.floor(Math.random() * 300);
}

/** fetch for RPC requests: limits how many run at once and retries rate limits and busy nodes. */
export async function rpcFetch(input, init) {
  for (let attempt = 0; ; attempt++) {
    await rpcSlot();
    let res;
    try {
      res = await fetch(input, init);
    } catch (e) {
      rpcRelease();
      // unreachable node: a few quick tries only, so a page never hangs on a dead RPC
      if (attempt >= 2) throw e;
      await sleepMs(retryDelay(attempt));
      continue;
    }
    rpcRelease();
    if (!RETRY_STATUS.has(res.status) || attempt >= RPC_RETRIES) return res;
    await res.body?.cancel().catch(() => {});
    await sleepMs(retryDelay(attempt, res));
  }
}

/** Connection settings for every server-side RPC client (web3.js Connection and createUmi). */
export const RPC_CONFIG = { commitment: 'confirmed', fetch: rpcFetch, disableRetryOnRateLimit: true };

let connection = null;

export function getConnection() {
  if (!connection) connection = new Connection(serverConfig().rpcUrl, RPC_CONFIG);
  return connection;
}

/** A normal wallet address (on the ed25519 curve) as a PublicKey, or null. */
export function toPublicKey(value) {
  try {
    const pk = new PublicKey(String(value || '').trim());
    return PublicKey.isOnCurve(pk.toBytes()) ? pk : null;
  } catch {
    return null;
  }
}

export function isWalletAddress(a) {
  return toPublicKey(a) !== null;
}

export const tokenProgramId = (program) =>
  program === TOKEN_2022_PROGRAM_ID.toBase58() ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;

// ── balances ──
/** SOL balance as a number (for display). */
export async function getSolBalance(owner) {
  const lamports = await getConnection().getBalance(owner, 'confirmed');
  return lamports / LAMPORTS_PER_SOL;
}

/** Token balance (ui number) for a mint, across SPL Token and Token-2022 accounts. */
export async function getTokenBalance(owner, mint) {
  const res = await getConnection().getParsedTokenAccountsByOwner(owner, { mint }, 'confirmed');
  let ui = 0;
  let decimals = null;
  for (const { account } of res.value) {
    const info = account.data?.parsed?.info?.tokenAmount;
    if (!info) continue;
    ui += Number(info.uiAmountString || 0);
    decimals = info.decimals;
  }
  return { ui, decimals };
}

export async function getLamports(owner) {
  return BigInt(await getConnection().getBalance(new PublicKey(owner), 'confirmed'));
}

/** Total raw balance of `mint` held by `owner` under `tokenProgram`. */
export async function getTokenRaw(owner, mint, tokenProgram) {
  const res = await getConnection().getParsedTokenAccountsByOwner(
    new PublicKey(owner),
    { mint: new PublicKey(mint) },
    'confirmed'
  );
  let total = 0n;
  for (const a of res.value) {
    if (a.account.owner.toBase58() !== tokenProgram) continue;
    const amt = a.account.data?.parsed?.info?.tokenAmount?.amount;
    if (amt) total += BigInt(amt);
  }
  return total;
}

/** Raw token amount held in a token account's data (Token and Token-2022 share this layout). */
export function tokenAccountAmount(data) {
  if (!data || data.length < 72) return 0n;
  return data.readBigUInt64LE(64);
}

// ── simulation ──
/**
 * Runs an unsigned transaction on the network without sending it (signatures not checked,
 * blockhash refreshed), so we know exactly what would happen before the wallet signs.
 */
export async function simulateTransaction(txBase64, addresses = []) {
  const tx = VersionedTransaction.deserialize(Buffer.from(txBase64, 'base64'));
  const res = await getConnection().simulateTransaction(tx, {
    sigVerify: false,
    replaceRecentBlockhash: true,
    commitment: 'confirmed',
    ...(addresses.length ? { accounts: { encoding: 'base64', addresses } } : {}),
  });
  const v = res.value;
  return {
    ok: !v.err,
    err: v.err,
    logs: v.logs ?? [],
    unitsConsumed: v.unitsConsumed ?? null,
    accounts: (v.accounts ?? []).map((a) =>
      a ? { lamports: a.lamports, data: Buffer.from(a.data?.[0] ?? '', 'base64') } : null
    ),
  };
}

/** A readable reason from a failed simulation / send (program logs included). */
export function explainTxError(err, logs = []) {
  const text = `${typeof err === 'string' ? err : JSON.stringify(err)} ${logs.join(' ')}`;
  if (/ProgramAccountNotFound|program that does not exist/i.test(text))
    return "A program this transaction needs isn't available on this network.";
  if (/insufficient lamports|InsufficientFundsForRent|insufficient funds for rent|InsufficientFundsForFee|AccountNotFound/i.test(text))
    return 'Not enough SOL in your wallet for this (including network fees and account rent).';
  if (/insufficient funds/i.test(text)) return 'Not enough tokens in your wallet for this.';
  if (/TooLittle|TooMuchSol|Slippage|ExceededSlippage/i.test(text)) return 'The price moved too much. Try again.';
  if (/BondingCurveComplete|bonding curve.*complete/i.test(text))
    return 'The token is moving to its new market right now. Try again in a minute.';
  if (/BlockhashNotFound|Blockhash not found/i.test(text)) return 'Took too long to sign. Try again.';
  const programErr = logs.find((l) => /Error Message:|failed:/i.test(l));
  if (programErr) return `The transaction would fail: ${programErr.replace(/^Program log: /, '').slice(0, 160)}`;
  // No program log to show (the logs were cut off, or it failed before running): give the error code so it can be traced.
  const code = err ? (typeof err === 'string' ? err : JSON.stringify(err)).slice(0, 120) : '';
  return `The transaction would fail on-chain${code ? ` (${code})` : ''}. Try again in a moment.`;
}

// ── fees + building ──
/** Priority fee (micro-lamports per CU). Helius estimate when the RPC is Helius, else a fixed value. */
export async function priorityFeeMicroLamports(accountKeys) {
  const fallback = 100_000;
  const url = serverConfig().rpcUrl;
  if (!/helius/i.test(url)) return fallback;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'pf',
        method: 'getPriorityFeeEstimate',
        params: [{ accountKeys, options: { priorityLevel: 'High' } }],
      }),
      signal: AbortSignal.timeout(4000),
    });
    const j = await res.json();
    const est = Math.ceil(j.result?.priorityFeeEstimate ?? fallback);
    return Math.min(Math.max(est, 10_000), 2_000_000);
  } catch {
    return fallback;
  }
}

/** Wraps instructions into an unsigned v0 transaction (base64). `signers` co-sign first (e.g. treasury). */
/**
 * Builds and (partly) signs a v0 transaction. With `reference: true` a random read-only address is
 * added (a 0-SOL transfer from the payer to itself), so the transaction can be found on chain later
 * even if it was sent some other way than through the site. Returns { transaction, lastValidBlockHeight,
 * feeLamports, reference } (reference is null when it didn't fit in the transaction).
 */
export async function buildTransaction({ payer, instructions, computeUnits, signers = [], lookupTables = [], reference = false }) {
  if (reference) {
    const ref = Keypair.generate().publicKey;
    const ix = SystemProgram.transfer({ fromPubkey: payer, toPubkey: payer, lamports: 0 });
    ix.keys.push({ pubkey: ref, isSigner: false, isWritable: false });
    try {
      const built = await buildTransaction({ payer, instructions: [...instructions, ix], computeUnits: computeUnits + 1_000, signers, lookupTables });
      return { ...built, reference: ref.toBase58() };
    } catch (e) {
      if (!/too large|overrun|encoding|RangeError/i.test(String(e.message))) throw e;
      // No room for the reference: the site still books it when it's sent through the site.
    }
  }
  const keys = Array.from(
    new Set(
      instructions.flatMap((ix) => [
        ix.programId.toBase58(),
        ...ix.keys.filter((k) => k.isWritable).map((k) => k.pubkey.toBase58()),
      ])
    )
  );
  const microLamports = await priorityFeeMicroLamports(keys.slice(0, 30));
  const { blockhash, lastValidBlockHeight } = await getConnection().getLatestBlockhash('confirmed');
  const message = new TransactionMessage({
    payerKey: payer,
    recentBlockhash: blockhash,
    instructions: [
      ComputeBudgetProgram.setComputeUnitLimit({ units: computeUnits }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports }),
      ...instructions,
    ],
  }).compileToV0Message(lookupTables);
  const tx = new VersionedTransaction(message);
  if (signers.length) tx.sign(signers);
  return {
    transaction: Buffer.from(tx.serialize()).toString('base64'),
    lastValidBlockHeight,
    feeLamports: Math.ceil((microLamports * computeUnits) / 1e6) + 5000,
    reference: null,
  };
}

/**
 * The confirmed transaction that used `reference` (see buildTransaction), if there is one:
 * { signature } when it went through, { failed: true } when it landed with an error, null when none.
 */
export async function findByReference(reference) {
  if (!reference) return null;
  const list = await getConnection().getSignaturesForAddress(new PublicKey(reference), { limit: 5 }, 'confirmed');
  const ok = list.find((s) => !s.err);
  if (ok) return { signature: ok.signature };
  return list.length ? { failed: true } : null;
}

/**
 * What happened to a transaction: 'confirmed', 'failed' (landed with an error), 'expired' (its
 * blockhash ran out and it never landed, so it never will), or 'pending' (can't tell yet).
 */
export async function settleSignature(signature, lastValidBlockHeight, waitMs = 100_000) {
  const c = getConnection();
  const started = Date.now();
  for (;;) {
    try {
      const { value } = await c.getSignatureStatuses([signature], { searchTransactionHistory: true });
      const s = value[0];
      if (s?.err) return 'failed';
      if (s && (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized')) return 'confirmed';
      if (!s && lastValidBlockHeight && (await c.getBlockHeight('confirmed')) > Number(lastValidBlockHeight) + 150) {
        // One last look: it could have landed right at the end.
        const again = (await c.getSignatureStatuses([signature], { searchTransactionHistory: true })).value[0];
        if (again?.err) return 'failed';
        return again ? 'confirmed' : 'expired';
      }
    } catch {
      // RPC hiccup: keep checking
    }
    if (Date.now() - started > waitMs) return 'pending';
    await new Promise((r) => setTimeout(r, 2500));
  }
}

/**
 * True once a prepared transaction can no longer land: the chain is past its blockhash's last valid
 * height. Without a height (older rows), falls back to the time it was made (200 seconds).
 */
export async function pastValidity(lastValid, createdAt) {
  if (lastValid == null) return Date.now() - new Date(createdAt).getTime() > 200_000;
  return (await getConnection().getBlockHeight('confirmed')) > Number(lastValid);
}

/** The signature (transaction id) of a signed base64 transaction. */
export const signatureOf = (base64) => bs58.encode(VersionedTransaction.deserialize(Buffer.from(base64, 'base64')).signatures[0]);

/**
 * Sends a payout the server signs (refunds, escrow) at most once, even across crashes and timeouts.
 * `pending` is what `save` stored on an earlier attempt ({ signature, lastValid }) or null; `build`
 * returns a fully signed transaction from buildTransaction. Returns the confirmed signature.
 */
export async function payOnce({ pending, save, build, signer }) {
  if (pending?.signature) {
    const state = await settleSignature(pending.signature, pending.lastValid);
    if (state === 'confirmed') return pending.signature;
    if (state === 'pending') throw new Error('An earlier payout is still landing. Checking again shortly.');
    await save(null); // it never landed: safe to send a new one
  }
  const built = await build();
  const signature = signatureOf(built.transaction);
  await save({ signature, lastValid: built.lastValidBlockHeight });
  try {
    await sendSignedTransaction(built.transaction, signer);
    return signature;
  } catch (e) {
    const state = await settleSignature(signature, built.lastValidBlockHeight).catch(() => 'pending');
    if (state === 'confirmed') return signature;
    if (state === 'failed' || state === 'expired') await save(null);
    throw e;
  }
}

/** transferChecked for either token program (adds transfer-hook accounts for Token-2022 when needed). */
export async function transferIx(source, mint, dest, owner, raw, decimals, program) {
  if (program.equals(TOKEN_2022_PROGRAM_ID)) {
    return createTransferCheckedWithTransferHookInstruction(
      getConnection(), source, mint, dest, owner, raw, decimals, [], 'confirmed', program
    );
  }
  return createTransferCheckedInstruction(source, mint, dest, owner, raw, decimals, [], program);
}

// ── withdrawals ──
export async function buildSolTransfer(from, to, lamports) {
  const payer = new PublicKey(from);
  return buildTransaction({
    payer,
    instructions: [SystemProgram.transfer({ fromPubkey: payer, toPubkey: new PublicKey(to), lamports })],
    computeUnits: 20_000,
  });
}

export async function buildTokenTransfer({ from, to, mint, decimals, tokenProgram, raw }) {
  const m = new PublicKey(mint);
  const program = tokenProgramId(tokenProgram);
  const f = new PublicKey(from);
  const t = new PublicKey(to);
  const fromAta = getAssociatedTokenAddressSync(m, f, true, program);
  const toAta = getAssociatedTokenAddressSync(m, t, true, program);
  return buildTransaction({
    payer: f,
    instructions: [
      createAssociatedTokenAccountIdempotentInstruction(f, toAta, t, m, program),
      await transferIx(fromAta, m, toAta, f, raw, decimals, program),
    ],
    computeUnits: 80_000,
  });
}

// ── sending ──
export class SendError extends Error {
  constructor(message, raw, logs) {
    super(message);
    this.raw = raw;
    this.logs = logs;
  }
}

function simplifyError(msg, logs = []) {
  if (/slippage|TooLittleSolReceived|TooMuchSolRequired|ExceededSlippage|6002|6003|6004/i.test(msg))
    return 'The price moved too much while sending. Try again.';
  if (/Blockhash not found/i.test(msg)) return 'Took too long to sign. Try again.';
  if (/simulation failed|insufficient|program that does not exist|custom program error/i.test(msg))
    return explainTxError(msg, logs);
  return msg.length > 200 ? msg.slice(0, 200) + '…' : msg;
}

/**
 * Sends a transaction the user signed in their wallet, through our RPC, and waits for
 * confirmation. Returns the signature, or throws with a readable error.
 */
export async function sendSignedTransaction(signedBase64, expectedSigner) {
  let tx;
  try {
    tx = VersionedTransaction.deserialize(Buffer.from(signedBase64, 'base64'));
  } catch {
    throw new Error('Invalid signed transaction');
  }
  const keys = tx.message.staticAccountKeys.map((k) => k.toBase58());
  const idx = keys.indexOf(expectedSigner);
  if (idx < 0 || idx >= tx.message.header.numRequiredSignatures || tx.signatures[idx].every((b) => b === 0)) {
    throw new Error("Transaction isn't signed by your wallet");
  }
  const c = getConnection();
  const raw = tx.serialize();
  const signature = bs58.encode(tx.signatures[0]);
  // A newer blockhash than the transaction's: once the chain is past it, the transaction can't land.
  const { lastValidBlockHeight } = await c.getLatestBlockhash('confirmed');
  try {
    await c.sendRawTransaction(raw, { skipPreflight: false, maxRetries: 3, preflightCommitment: 'confirmed' });
  } catch (e) {
    const msg = e.message;
    const logs = e.logs ?? e.transactionLogs ?? [];
    // Rejected by the simulation: it was never sent. Anything else (a timeout, a dropped connection)
    // may still have reached the network, so keep watching for it below instead of calling it failed.
    if (/simulation failed|preflight|blockhash not found|insufficient/i.test(msg) || logs.length) {
      throw new SendError(simplifyError(msg, logs), msg, logs);
    }
  }
  const started = Date.now();
  // Only give up once the transaction can no longer land (or after 3 minutes of not being able to tell).
  while (Date.now() - started < 180_000) {
    try {
      const { value } = await c.getSignatureStatuses([signature]);
      const s = value[0];
      if (s?.err) throw new SendError('Transaction failed on-chain: ' + JSON.stringify(s.err), JSON.stringify(s.err), []);
      if (s && (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized')) return signature;
      const height = await c.getBlockHeight('confirmed');
      if (height > lastValidBlockHeight + 150) {
        const last = (await c.getSignatureStatuses([signature], { searchTransactionHistory: true })).value[0];
        if (last && !last.err) return signature;
        break;
      }
    } catch (e) {
      if (e instanceof SendError) throw e;
      // RPC hiccup: keep watching
    }
    await new Promise((r) => setTimeout(r, 2000));
    await c.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => undefined);
  }
  throw new Error('Transaction expired before it was confirmed. Nothing was charged, try again.');
}
