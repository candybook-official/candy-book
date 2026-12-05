import bs58 from 'bs58';
import { Uploader } from '@irys/upload';
import { Solana } from '@irys/upload-solana';
import { cluster, serverConfig } from './config';
import { deployerKeypair } from './keys';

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

/** Tops the deployer's Irys balance up to at least `needLamports`. Returns the lamports sent (0n if none). */
export async function fundIrys(needLamports) {
  const irys = await getIrys();
  const balance = BigInt((await irys.getBalance()).toFixed(0));
  if (balance >= needLamports) return { sent: 0n, txId: null };
  const amount = needLamports - balance;
  const res = await irys.fund(amount.toString());
  return { sent: amount, txId: res.id };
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
