import { create } from '@metaplex-foundation/mpl-core';
import { publicKey } from '@metaplex-foundation/umi';
import { deployerKeypair } from '../keys';
import { getUmi, umiSigner } from '../umi';

/*
 * Metaplex Core without a Candy Machine (buyers pick their NFT): the server mints the chosen item
 * straight into the collection, signing as the collection's authority. Royalties come from the
 * collection's Royalties plugin, like every Core NFT in it.
 */

/** Mint one item to `owner`. `asset` and `payer` are Umi signers. */
export function directMint(c, { asset, owner, payer, name, uri }) {
  const umi = getUmi();
  return create(umi, {
    asset,
    collection: { publicKey: publicKey(c.collection_address) },
    authority: umiSigner(deployerKeypair()),
    payer,
    owner: publicKey(owner),
    name,
    uri,
  });
}
