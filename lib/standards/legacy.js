import { generateSigner, none, percentAmount, publicKey, some } from '@metaplex-foundation/umi';
import { createNft, fetchMetadataFromSeeds, TokenStandard, transferV1, updateV1 } from '@metaplex-foundation/mpl-token-metadata';
import {
  addConfigLines,
  create,
  deleteCandyGuard,
  deleteCandyMachine,
  fetchCandyMachine,
  findCandyGuardPda,
  getLutAddressesForCandyMachine,
  mintV2,
} from '@metaplex-foundation/mpl-candy-machine';
import { createLut, extendLut, fetchAddressLookupTable } from '@metaplex-foundation/mpl-toolbox';
import { getLegacyUmi, umiSigner } from '../umi';

/*
 * Metaplex Legacy (Token Metadata) launches: a collection NFT, a Candy Machine v3 + Candy Guard, and an
 * address lookup table so the mint transaction (price + fees + mint) fits in one Solana transaction.
 * Minted NFTs carry their own update authority, which is handed to the creator when the mint closes.
 */

export const legacyUmi = () => getLegacyUmi();

const creatorsOf = (payouts) => payouts.map((p) => ({ address: publicKey(p.wallet), verified: false, percentageShare: p.pct }));

export function createCollectionNft(c, uri, payouts) {
  const umi = legacyUmi();
  const mint = generateSigner(umi);
  const builder = createNft(umi, {
    mint,
    name: c.name,
    symbol: c.symbol || '',
    uri,
    sellerFeeBasisPoints: percentAmount(c.royalty_bps / 100, 2),
    // No collection size record: Token Metadata now writes new sized collections in a newer format that the
    // Candy Machine v3 program can't read, which made every Legacy mint fail ("Unexpected variant index: 1").
    // An unsized collection NFT verifies its items the same way.
    collectionDetails: none(),
    creators: some(creatorsOf(payouts).map((x) => ({ address: x.address, verified: false, share: x.percentageShare }))),
  });
  return { mint, builder };
}

export async function createMachine(c, { cm, hiddenName, hiddenUri, revealHash, nameLength, uriLength, gateway, guards, groups, payouts }) {
  const umi = legacyUmi();
  return create(umi, {
    candyMachine: cm,
    collectionMint: publicKey(c.collection_address),
    collectionUpdateAuthority: umi.identity,
    tokenStandard: TokenStandard.NonFungible,
    sellerFeeBasisPoints: percentAmount(c.royalty_bps / 100, 2),
    itemsAvailable: c.supply,
    symbol: c.symbol || '',
    maxEditionSupply: 0,
    isMutable: true,
    creators: creatorsOf(payouts),
    configLineSettings: c.hidden ? none() : some({ prefixName: '', nameLength, prefixUri: gateway, uriLength, isSequential: false }),
    hiddenSettings: c.hidden ? some({ name: hiddenName, uri: hiddenUri, hash: revealHash }) : none(),
    guards,
    groups,
  });
}

export const guardPda = (cm) => findCandyGuardPda(legacyUmi(), { base: cm })[0];

export const addLines = (c, index, configLines) => addConfigLines(legacyUmi(), { candyMachine: publicKey(c.candy_machine), index, configLines });

export const fetchMachine = (address) => fetchCandyMachine(legacyUmi(), publicKey(address));

/** Builds the lookup table: Candy Machine accounts + our payment accounts. Returns { builders, lut }. */
export async function lookupTable(c, extraAddresses) {
  const umi = legacyUmi();
  const slot = await umi.rpc.getSlot({ commitment: 'finalized' });
  const cmAddresses = await getLutAddressesForCandyMachine(umi, publicKey(c.candy_machine), umi.identity.publicKey);
  const [createBuilder, lut] = createLut(umi, { recentSlot: slot, addresses: cmAddresses });
  const extra = extraAddresses.filter((a) => !cmAddresses.some((x) => x.toString() === a)).map((a) => publicKey(a));
  const builders = [createBuilder];
  for (let i = 0; i < extra.length; i += 20) {
    builders.push(extendLut(umi, { address: lut.publicKey, addresses: extra.slice(i, i + 20) }));
  }
  return { builders, lut: lut.publicKey.toString() };
}

/** Mint instructions for a buyer (payer + minter = buyer; the server co-signs as third-party signer). */
export function buyerMint(c, { nftMint, buyer, serverSigner, group, withLimit }) {
  const umi = legacyUmi();
  return mintV2(umi, {
    candyMachine: publicKey(c.candy_machine),
    candyGuard: publicKey(c.candy_guard),
    nftMint,
    collectionMint: publicKey(c.collection_address),
    collectionUpdateAuthority: umi.identity.publicKey,
    tokenStandard: TokenStandard.NonFungible,
    payer: buyer,
    minter: buyer,
    // Defaults to the server's own wallet, which never signs a buyer's mint ("did not pass signature verification").
    nftMintAuthority: buyer,
    group: some(group),
    mintArgs: { thirdPartySigner: some({ signer: serverSigner }), ...(withLimit ? { mintLimit: some({ id: 1 }) } : {}) },
  });
}

/** Airdrop: the deployer mints (paid from the creator's airdrop deposit) and sends it to `owner`. */
export async function airdropMint(c, owner, serverKp) {
  const umi = legacyUmi();
  const nftMint = generateSigner(umi);
  const builder = mintV2(umi, {
    candyMachine: publicKey(c.candy_machine),
    candyGuard: publicKey(c.candy_guard),
    nftMint,
    collectionMint: publicKey(c.collection_address),
    collectionUpdateAuthority: umi.identity.publicKey,
    tokenStandard: TokenStandard.NonFungible,
    group: some('drop'),
    mintArgs: { thirdPartySigner: some({ signer: umiSigner(serverKp) }) },
  }).add(
    transferV1(umi, {
      mint: nftMint.publicKey,
      authority: umi.identity,
      tokenOwner: umi.identity.publicKey,
      destinationOwner: publicKey(owner),
      tokenStandard: TokenStandard.NonFungible,
    })
  );
  return { nftMint, builder: await withLut(builder, c) };
}

export async function withLut(builder, c) {
  if (!c.lookup_table) return builder;
  const lut = await fetchAddressLookupTable(legacyUmi(), publicKey(c.lookup_table));
  return builder.setAddressLookupTables([lut]);
}

/** Reveal: give minted NFTs their real name + metadata link. */
export async function revealBuilder(items) {
  const umi = legacyUmi();
  let builder = null;
  for (const { mint, name, uri } of items) {
    const current = await fetchMetadataFromSeeds(umi, { mint: publicKey(mint) });
    const ix = updateV1(umi, { mint: publicKey(mint), authority: umi.identity, data: some({ ...current, name, uri }) });
    builder = builder ? builder.add(ix) : ix;
  }
  return builder;
}

/** Hand NFTs (or the collection NFT) to the creator as update authority. */
export function moveAuthority(mints, creator) {
  const umi = legacyUmi();
  let builder = null;
  for (const mint of mints) {
    const ix = updateV1(umi, { mint: publicKey(mint), authority: umi.identity, newUpdateAuthority: some(publicKey(creator)) });
    builder = builder ? builder.add(ix) : ix;
  }
  return builder;
}

export const deleteMachine = (c) => deleteCandyMachine(legacyUmi(), { candyMachine: publicKey(c.candy_machine) });
export const deleteGuard = (c) => deleteCandyGuard(legacyUmi(), { candyGuard: publicKey(c.candy_guard) });

/** Has the collection NFT's update authority already been handed to `creator`? */
export async function collectionMovedTo(c, creator) {
  const meta = await fetchMetadataFromSeeds(legacyUmi(), { mint: publicKey(c.collection_address) });
  return meta.updateAuthority.toString() === creator;
}
