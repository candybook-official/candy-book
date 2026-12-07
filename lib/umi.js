import bs58 from 'bs58';
import { createUmi } from '@metaplex-foundation/umi-bundle-defaults';
import { createSignerFromKeypair, signerIdentity } from '@metaplex-foundation/umi';
import { fromWeb3JsKeypair } from '@metaplex-foundation/umi-web3js-adapters';
import { mplCore } from '@metaplex-foundation/mpl-core';
import { mplCandyMachine } from '@metaplex-foundation/mpl-core-candy-machine';
import { mplCandyMachine as mplLegacyCandyMachine } from '@metaplex-foundation/mpl-candy-machine';
import { mplTokenMetadata } from '@metaplex-foundation/mpl-token-metadata';
import { mplBubblegum } from '@metaplex-foundation/mpl-bubblegum';
import { setComputeUnitLimit, setComputeUnitPrice } from '@metaplex-foundation/mpl-toolbox';
import { serverConfig } from './config';
import { deployerKeypair } from './keys';
import { getConnection, priorityFeeMicroLamports, RPC_CONFIG } from './solana';

/*
 * Metaplex (Umi) client. The deployer wallet is the identity and payer: it sends the deploy and
 * close transactions, paid for out of the creator's SOL deposit.
 */

let umi = null;

export function getUmi() {
  if (umi) return umi;
  const u = createUmi(serverConfig().rpcUrl, RPC_CONFIG)
    .use(mplCore())
    .use(mplCandyMachine())
    .use(mplTokenMetadata())
    .use(mplBubblegum());
  const signer = createSignerFromKeypair(u, fromWeb3JsKeypair(deployerKeypair()));
  umi = u.use(signerIdentity(signer));
  return umi;
}

let legacyUmi = null;

/**
 * Separate client for Metaplex Legacy (Token Metadata) Candy Machines: both Candy Machine packages
 * register guards under the same names, so they can't share one client.
 */
export function getLegacyUmi() {
  if (legacyUmi) return legacyUmi;
  const u = createUmi(serverConfig().rpcUrl, RPC_CONFIG).use(mplTokenMetadata()).use(mplLegacyCandyMachine());
  legacyUmi = u.use(signerIdentity(createSignerFromKeypair(u, fromWeb3JsKeypair(deployerKeypair()))));
  return legacyUmi;
}

/** Umi signer for any web3.js Keypair (asset keypairs, the server signer). */
export function umiSigner(kp) {
  return createSignerFromKeypair(getUmi(), fromWeb3JsKeypair(kp));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** How many lamports the deployer gained (+) or lost (-) in a confirmed transaction. */
export async function deployerDelta(signature, fallback) {
  for (let i = 0; i < 8; i++) {
    const tx = await getConnection()
      .getTransaction(signature, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' })
      .catch(() => null);
    if (tx?.meta) {
      const keys = tx.transaction.message.staticAccountKeys ?? tx.transaction.message.accountKeys;
      const me = deployerKeypair().publicKey.toBase58();
      const idx = keys.findIndex((k) => k.toBase58() === me);
      if (idx >= 0) return BigInt(tx.meta.postBalances[idx]) - BigInt(tx.meta.preBalances[idx]);
    }
    await sleep(1500);
  }
  return BigInt(fallback);
}

/**
 * Sends a Umi transaction from the deployer with a priority fee, waits for confirmation and
 * returns { signature, delta } (delta = the deployer's SOL change, fees and rent included).
 */
export async function sendDeployerTx(builder, computeUnits = 200_000, u = getUmi()) {
  const microLamports = await priorityFeeMicroLamports([]);
  const tx = builder
    .prepend(setComputeUnitPrice(u, { microLamports }))
    .prepend(setComputeUnitLimit(u, { units: computeUnits }));
  const res = await tx.sendAndConfirm(u, { send: { skipPreflight: false }, confirm: { commitment: 'confirmed' } });
  if (res.result.value.err) throw new Error('Transaction failed: ' + JSON.stringify(res.result.value.err));
  const signature = bs58.encode(res.signature);
  const estFee = -(5000 + Math.ceil((microLamports * computeUnits) / 1e6));
  return { signature, delta: await deployerDelta(signature, estFee) };
}

/** Estimated network fee for one deployer transaction of `computeUnits`. */
export async function deployerTxFee(computeUnits = 200_000) {
  const microLamports = await priorityFeeMicroLamports([]);
  return BigInt(5000 + Math.ceil((microLamports * computeUnits) / 1e6));
}
