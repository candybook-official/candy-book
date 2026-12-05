import bs58 from 'bs58';
import { createNoopSigner, generateSigner, publicKey, some } from '@metaplex-foundation/umi';
import { createLut, extendLut } from '@metaplex-foundation/mpl-toolbox';
import { createTreeV2, mintV2, parseLeafFromMintV2Transaction } from '@metaplex-foundation/mpl-bubblegum';
import { getUmi } from '../umi';

/*
 * Compressed launches (Bubblegum v2): NFTs live as leaves in a merkle tree and belong to a Metaplex Core
 * collection with the BubblegumV2 plugin. There's no Candy Machine: the server picks the next random
 * item, builds the mint and co-signs it as the tree's and collection's authority, so phase rules,
 * limits and supply are enforced by the server. Minting costs almost nothing per NFT; the creator pays
 * the tree up front (it's sized for the supply).
 */

export const treeBuilder = async ({ depth, buffer, canopy }) => {
  const umi = getUmi();
  const merkleTree = generateSigner(umi);
  const builder = await createTreeV2(umi, { merkleTree, maxDepth: depth, maxBufferSize: buffer, canopyDepth: canopy, public: false });
  return { merkleTree, builder };
};

const creatorsOf = (payouts) => payouts.map((p) => ({ address: publicKey(p.wallet), verified: false, share: p.pct }));

/** One cNFT mint into the collection; `payer` pays the network fee (the buyer, or the deployer for airdrops). */
export function mintBuilder(c, { owner, payer, name, uri, payouts }) {
  const umi = getUmi();
  return mintV2(umi, {
    payer,
    treeCreatorOrDelegate: umi.identity,
    collectionAuthority: umi.identity,
    leafOwner: publicKey(owner),
    merkleTree: publicKey(c.merkle_tree),
    coreCollection: publicKey(c.collection_address),
    metadata: {
      name,
      uri,
      symbol: c.symbol || '',
      sellerFeeBasisPoints: c.royalty_bps,
      collection: some(publicKey(c.collection_address)),
      creators: creatorsOf(payouts),
    },
  });
}

/** The NFT's id after a confirmed mint. */
export async function assetIdFromMint(signature) {
  const leaf = await parseLeafFromMintV2Transaction(getUmi(), bs58.decode(signature));
  return leaf.id.toString();
}

/**
 * Lookup table for the mint transaction (tree, collection, programs + our payment accounts), so a mint
 * with several payout wallets, a referral and the fee split still fits in one transaction.
 */
export async function lookupTable(c, extraAddresses, payouts) {
  const umi = getUmi();
  const dummy = generateSigner(umi).publicKey;
  const ixs = mintBuilder(c, { owner: dummy, payer: createNoopSigner(dummy), name: 'x', uri: 'x', payouts }).getInstructions();
  const addresses = new Set();
  for (const ix of ixs) {
    addresses.add(ix.programId.toString());
    for (const k of ix.keys) if (!k.isSigner && k.pubkey.toString() !== dummy.toString()) addresses.add(k.pubkey.toString());
  }
  for (const a of extraAddresses) addresses.add(a);
  const list = [...addresses].map((a) => publicKey(a));
  const slot = await umi.rpc.getSlot({ commitment: 'finalized' });
  const [createBuilder, lut] = createLut(umi, { recentSlot: slot, addresses: list.slice(0, 20) });
  const builders = [createBuilder];
  for (let i = 20; i < list.length; i += 20) builders.push(extendLut(umi, { address: lut.publicKey, addresses: list.slice(i, i + 20) }));
  return { builders, lut: lut.publicKey.toString() };
}
