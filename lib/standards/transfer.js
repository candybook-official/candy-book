import { PublicKey } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createCloseAccountInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { createNoopSigner, publicKey } from '@metaplex-foundation/umi';
import { createUmi } from '@metaplex-foundation/umi-bundle-defaults';
import { toWeb3JsInstruction } from '@metaplex-foundation/umi-web3js-adapters';
import { transferV1 } from '@metaplex-foundation/mpl-core';
import { dasApi } from '@metaplex-foundation/digital-asset-standard-api';
import { getAssetWithProof, mplBubblegum, transferV2 } from '@metaplex-foundation/mpl-bubblegum';
import { serverConfig } from '../config';
import { getConnection, RPC_CONFIG } from '../solana';
import { getUmi } from '../umi';

/*
 * Moving one NFT between two wallets, for each standard (used by the pool and the marketplace).
 * Returns web3.js instructions, the compute budget they need and any lookup tables.
 * `from` must sign; `payer` pays any rent and the network fee. For Legacy NFTs the emptied token
 * account's rent goes back to `rentTo` (default: the payer).
 */

let dasUmi = null;
/** Umi client on the DAS RPC (compressed NFTs need their proof from the NFT index). */
export function getDasUmi() {
  if (!dasUmi) dasUmi = createUmi(process.env.DAS_RPC_URL || serverConfig().rpcUrl, RPC_CONFIG).use(dasApi()).use(mplBubblegum());
  return dasUmi;
}

const noop = (a) => createNoopSigner(publicKey(a));

export async function nftTransfer(c, { asset, from, to, payer, rentTo }) {
  // Third-party collections: the NFT's own standard, tree and collection, read fresh for each move.
  if (Number(c.external)) {
    const { externalTransfer } = await import('./external');
    return externalTransfer({ asset, from, to, payer, rentTo });
  }
  const std = c.standard ?? 'core';

  if (std === 'legacy') {
    // A Token Metadata NFT is one token in a token account: move it and close the old account
    // (its rent goes to `rentTo`, or whoever pays for this transaction).
    const mint = new PublicKey(asset);
    const owner = new PublicKey(from);
    const dest = new PublicKey(to);
    const payerKey = new PublicKey(payer);
    const fromAta = getAssociatedTokenAddressSync(mint, owner, true, TOKEN_PROGRAM_ID);
    const toAta = getAssociatedTokenAddressSync(mint, dest, true, TOKEN_PROGRAM_ID);
    return {
      ixs: [
        createAssociatedTokenAccountIdempotentInstruction(payerKey, toAta, dest, mint, TOKEN_PROGRAM_ID),
        createTransferCheckedInstruction(fromAta, mint, toAta, owner, 1n, 0, [], TOKEN_PROGRAM_ID),
        createCloseAccountInstruction(fromAta, new PublicKey(rentTo || payer), owner, [], TOKEN_PROGRAM_ID),
      ],
      computeUnits: 60_000,
      lookupTables: [],
    };
  }

  if (std === 'compressed') {
    const das = getDasUmi();
    const withProof = await getAssetWithProof(das, publicKey(asset), { truncateCanopy: true });
    const ixs = transferV2(das, {
      ...withProof,
      payer: noop(payer),
      authority: noop(from),
      leafOwner: publicKey(from),
      newLeafOwner: publicKey(to),
      merkleTree: publicKey(c.merkle_tree),
      coreCollection: publicKey(c.collection_address),
    })
      .getInstructions()
      .map(toWeb3JsInstruction);
    const lookupTables = [];
    if (c.lookup_table) {
      const lut = (await getConnection().getAddressLookupTable(new PublicKey(c.lookup_table))).value;
      if (lut) lookupTables.push(lut);
    }
    return { ixs, computeUnits: 220_000, lookupTables };
  }

  // Metaplex Core
  const ixs = transferV1(getUmi(), {
    asset: publicKey(asset),
    collection: publicKey(c.collection_address),
    payer: noop(payer),
    authority: noop(from),
    newOwner: publicKey(to),
  })
    .getInstructions()
    .map(toWeb3JsInstruction);
  return { ixs, computeUnits: 80_000, lookupTables: [] };
}
