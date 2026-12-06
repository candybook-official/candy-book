import bs58 from 'bs58';
import { Uploader } from '@irys/upload';
import { Solana } from '@irys/upload-solana';
import { cluster, serverConfig } from './config';
import { deployerKeypair } from './keys';
import { PublicKey, SystemProgram } from '@solana/web3.js';
import { buildTransaction, getConnection, payOnce, settleSignature } from './solana';

/*
 * Arweave storage through Irys, paid in SOL from the deployer wallet, which the creator funds in
 * their launch payment (the quote is shown to them before they pay).
 * Devnet uploads go to Irys devnet (free test SOL, files kept ~60 days).
 */

let irysPromise = null;

export function getIrys() {
  if (!irysPromise) {
    const b = Uploader(Solana).withWallet(bs58.encode(deployerKeypair().secretKey)).withRpc(serverConfig().rpcUrl);
    irysPromise = (cluster === 'mainnet' ? b.mainnet() : b.devnet()).build();
    irysPromise.catch(() => {
      irysPromise = null;
    });
  }
  return irysPromise;
}

/** Where uploaded files are served from: prefix + id. */
export const arweaveGateway = () => (cluster === 'mainnet' ? 'https://gateway.irys.xyz/' : 'https://devnet.irys.xyz/');

const CHUNK = 262_144; // Arweave prices storage in 256 KiB chunks

/** Lamports to store files of these sizes (each file priced on its own, as Irys does). */
export async function quoteSizes(sizes) {
  const irys = await getIrys();
  const byChunks = new Map();
  for (const s of sizes) {
    const chunks = Math.max(1, Math.ceil(s / CHUNK));
    byChunks.set(chunks, (byChunks.get(chunks) ?? 0) + 1);
  }
  let total = 0n;
  for (const [chunks, count] of byChunks) {
    const price = BigInt((await irys.getPrice(chunks * CHUNK)).toFixed(0));
    total += price * BigInt(count);
  }
  return total;
}

/** Waits until a signature is finalized (Irys only credits finalized transfers). */
async function waitFinalized(signature, waitMs = 90_000) {
  const started = Date.now();
  while (Date.now() - started < waitMs) {
    const s = (await getConnection().getSignatureStatuses([signature], { searchTransactionHistory: true }).catch(() => null))?.value?.[0];
    if (s?.err) throw new Error(`Storage top-up ${signature} failed on chain`);
    if (s?.confirmationStatus === 'finalized') return;
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error('Storage top-up is still finalizing. Checking again shortly.');
}

/** Tells Irys about a finalized top-up so it credits the balance. "Already" counts as done. */
async function creditIrys(signature) {
  const irys = await getIrys();
  await waitFinalized(signature);
  let last;
  for (let i = 0; i < 6; i++) {
    try {
      await irys.funder.submitFundTransaction(signature);
      return;
    } catch (e) {
      if (/already/i.test(String(e?.message))) return;
      last = e;
      await new Promise((r) => setTimeout(r, 3000 * (i + 1)));
    }
  }
  throw last;
}

/**
 * Tops the deployer's Irys balance up to at least `needLamports`. Returns the lamports sent (0n if none).
 *
 * The transfer is built and sent by the site itself (our blockhash, preflight and confirmation, the same
 * as every other server payout) instead of irys.fund(), which fetched a finalized blockhash and failed
 * with "Blockhash not found" on load-balanced RPCs. It is sent at most once: `pending` is what `save`
 * stored on an earlier attempt ({ signature, lastValid, lamports }), and a retry finishes that transfer
 * (credits it on Irys) instead of paying again.
 */
export async function fundIrys(needLamports, { pending = null, save = async () => {} } = {}) {
  const irys = await getIrys();
  if (pending?.signature) {
    const state = await settleSignature(pending.signature, pending.lastValid);
    if (state === 'confirmed') {
      await creditIrys(pending.signature);
      await save(null);
      return { sent: BigInt(pending.lamports ?? 0), txId: pending.signature };
    }
    if (state === 'pending') throw new Error('An earlier storage top-up is still landing. Checking again shortly.');
    await save(null); // it never landed: safe to send a new one
  }
  const balance = BigInt((await irys.getBalance()).toFixed(0));
  if (balance >= needLamports) return { sent: 0n, txId: null };
  const amount = needLamports - balance;
  const to = await irys.utils.getBundlerAddress(irys.utils.token);
  const deployer = deployerKeypair();
  const signature = await payOnce({
    pending: null,
    save: (p) => save(p ? { ...p, lamports: amount.toString() } : null),
    build: () =>
      buildTransaction({
        payer: deployer.publicKey,
        instructions: [SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: new PublicKey(to), lamports: amount })],
        computeUnits: 20_000,
        signers: [deployer],
      }),
    signer: deployer.publicKey.toBase58(),
  });
  await creditIrys(signature);
  await save(null);
  return { sent: amount, txId: signature };
}

/**
 * Signs a file locally without uploading it. The id is known right away (tx.id), so metadata can
 * point at an image before either is uploaded.
 */
export async function irysSign(data, contentType) {
  const irys = await getIrys();
  const tx = irys.createTransaction(data, { tags: [{ name: 'Content-Type', value: contentType }] });
  await tx.sign();
  return tx;
}

/**
 * Uploads signed files in one request (a bundle). Each file keeps its own id and link.
 * If the bundle keeps failing, the files are sent one by one instead (same ids).
 */
export async function irysUploadSigned(txs) {
  if (!txs.length) return;
  const irys = await getIrys();
  for (let i = 0; i < 3; i++) {
    try {
      await irys.uploader.uploadBundle(txs);
      return;
    } catch (e) {
      console.error('[irys] bundle upload failed:', e.message);
      await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
    }
  }
  let next = 0;
  const workers = Array.from({ length: Math.min(8, txs.length) }, async () => {
    while (next < txs.length) {
      const tx = txs[next++];
      let last;
      for (let i = 0; i < 4; i++) {
        try {
          await tx.upload();
          last = null;
          break;
        } catch (e) {
          // Irys answers 201 "already received" when the bundle got through after all.
          if (/already/i.test(String(e.message))) {
            last = null;
            break;
          }
          last = e;
          await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
        }
      }
      if (last) throw last;
    }
  });
  await Promise.all(workers);
}

/** Uploads bytes and returns the Irys id. Retries on errors. */
export async function irysUpload(data, contentType) {
  const irys = await getIrys();
  let last;
  for (let i = 0; i < 4; i++) {
    try {
      const res = await irys.upload(data, { tags: [{ name: 'Content-Type', value: contentType }] });
      return res.id;
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
  throw last;
}
