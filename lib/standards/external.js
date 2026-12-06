import { PublicKey } from '@solana/web3.js';
import {
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createCloseAccountInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import { createNoopSigner, publicKey, unwrapOption } from '@metaplex-foundation/umi';
import { toWeb3JsInstruction } from '@metaplex-foundation/umi-web3js-adapters';
import { fetchAsset as fetchCoreAsset, transferV1 as coreTransfer } from '@metaplex-foundation/mpl-core';
import { TokenStandard, fetchMetadataFromSeeds, transferV1 as tmTransfer } from '@metaplex-foundation/mpl-token-metadata';
import { getAssetWithProof, transfer as bubblegumTransfer, transferV2 as bubblegumTransferV2 } from '@metaplex-foundation/mpl-bubblegum';
import { rawAsset } from '../das';
import { getConnection } from '../solana';
import { getUmi } from '../umi';
import { getDasUmi } from './transfer';

/*
 * Third-party NFTs: NFTs from any verified collection that wasn't launched on Candybook.
 *
 *   core        Metaplex Core asset (transfer through mpl-core, with its collection)
 *   legacy      Token Metadata NFT or print edition (a plain token transfer)
 *   pnft        Token Metadata programmable NFT (transfer through Token Metadata, with its rule set)
 *   compressed  Bubblegum cNFT, v1 or v2 tree (transfer with a proof from the NFT index)
 *
 * Everything is read from the chain / the NFT index each time an NFT moves, and every transaction is
 * simulated before anyone signs it, so a collection with its own transfer rules (staking locks, rule
 * sets that block marketplaces, frozen assets) fails up front with a readable error instead of on chain.
 */

export class ExternalError extends Error {}

const noop = (a) => createNoopSigner(publicKey(a));
const MPL_ACCOUNT_COMPRESSION = 'mcmt6YrQEMKw8Mw43FmpRLmf7BqRnFMKmAcbxE3xkAW'; // Bubblegum v2 trees
const TM_INTERFACES = new Set(['V1_NFT', 'V1_PRINT', 'LEGACY_NFT']);

/**
 * What kind of NFT a raw index entry is, and where it belongs. Throws ExternalError for anything the
 * marketplace can't trade (no verified collection, fungible or semi-fungible tokens, Token-2022, burned).
 * Returns { standard, collection, owner, frozen, tree }.
 */
export function classify(a) {
  if (!a) throw new ExternalError("Couldn't find that NFT. Try again in a moment.");
  if (a.burnt) throw new ExternalError('That NFT was burned');
  const g = a.grouping?.find((x) => x.group_key === 'collection' && x.group_value);
  if (!g || g.verified === false) throw new ExternalError('Only NFTs from a verified collection can be traded on Candybook');
  const iface = String(a.interface ?? '');
  let standard;
  if (a.compression?.compressed) standard = 'compressed';
  else if (iface === 'MplCoreAsset') standard = 'core';
  else if (iface === 'ProgrammableNFT') standard = 'pnft';
  else if (TM_INTERFACES.has(iface)) standard = 'legacy';
  else throw new ExternalError("That isn't an NFT Candybook can trade");
  if (standard === 'legacy' || standard === 'pnft') {
    const t = a.token_info ?? {};
    if (t.token_program && t.token_program !== TOKEN_PROGRAM_ID.toBase58()) throw new ExternalError("Token-2022 NFTs can't be traded on Candybook yet");
    if (Number(t.decimals ?? 0) !== 0 || Number(t.supply ?? 1) !== 1) throw new ExternalError("That token isn't a one-of-one NFT, so it can't be traded here");
  }
  return {
    standard,
    collection: g.group_value,
    owner: a.ownership?.owner ?? null,
    // Programmable NFTs always sit in a frozen token account (that's how their rules are enforced), so
    // "frozen" only means locked for the other standards. A locked pNFT fails in the simulation instead.
    frozen: standard === 'pnft' ? false : Boolean(a.ownership?.frozen),
    tree: a.compression?.tree ?? null,
  };
}

/** The token account holding a Token Metadata NFT for `owner` (its ATA, or an older non-ATA account). */
async function tokenAccountOf(mint, owner) {
  const ata = getAssociatedTokenAddressSync(mint, owner, true, TOKEN_PROGRAM_ID);
  const { value } = await getConnection().getParsedTokenAccountsByOwner(owner, { mint }, 'confirmed');
  const holding = value.filter((v) => v.account.data?.parsed?.info?.tokenAmount?.amount === '1');
  const pick = holding.find((v) => v.pubkey.equals(ata)) ?? holding[0];
  if (!pick) throw new ExternalError("That NFT isn't in the wallet it should be in. Refresh and try again.");
  return pick.pubkey;
}

/**
 * Instructions that move one third-party NFT from `from` to `to`. `from` signs, `payer` pays rent and fees.
 * Returns { ixs, computeUnits, lookupTables } like nftTransfer.
 */
export async function externalTransfer({ asset, from, to, payer, rentTo }) {
  const raw = await rawAsset(asset).catch(() => null);
  const info = classify(raw);

  if (info.standard === 'core') {
    const ixs = coreTransfer(getUmi(), {
      asset: publicKey(asset),
      collection: publicKey(info.collection),
      payer: noop(payer),
      authority: noop(from),
      newOwner: publicKey(to),
    })
      .getInstructions()
      .map(toWeb3JsInstruction);
    return { ixs, computeUnits: 150_000, lookupTables: [] };
  }

  if (info.standard === 'legacy') {
    const mint = new PublicKey(asset);
    const owner = new PublicKey(from);
    const dest = new PublicKey(to);
    const payerKey = new PublicKey(payer);
    const source = await tokenAccountOf(mint, owner);
    const toAta = getAssociatedTokenAddressSync(mint, dest, true, TOKEN_PROGRAM_ID);
    return {
      ixs: [
        createAssociatedTokenAccountIdempotentInstruction(payerKey, toAta, dest, mint, TOKEN_PROGRAM_ID),
        createTransferCheckedInstruction(source, mint, toAta, owner, 1n, 0, [], TOKEN_PROGRAM_ID),
        createCloseAccountInstruction(source, new PublicKey(rentTo || payer), owner, [], TOKEN_PROGRAM_ID),
      ],
      computeUnits: 60_000,
      lookupTables: [],
    };
  }

  if (info.standard === 'pnft') {
    const umi = getUmi();
    const mint = new PublicKey(asset);
    const source = await tokenAccountOf(mint, new PublicKey(from));
    const md = await fetchMetadataFromSeeds(umi, { mint: publicKey(asset) });
    const config = unwrapOption(md.programmableConfig);
    const ruleSet = config ? unwrapOption(config.ruleSet) : null;
    const ixs = tmTransfer(umi, {
      mint: publicKey(asset),
      authority: noop(from),
      tokenOwner: publicKey(from),
      token: publicKey(source.toBase58()),
      destinationOwner: publicKey(to),
      payer: noop(payer),
      tokenStandard: TokenStandard.ProgrammableNonFungible,
      ...(ruleSet ? { authorizationRules: ruleSet } : {}),
    })
      .getInstructions()
      .map(toWeb3JsInstruction);
    return { ixs, computeUnits: 300_000, lookupTables: [] };
  }

  // Compressed: Bubblegum v1 trees (most cNFTs) or v2 trees (cNFTs in a Core collection).
  const das = getDasUmi();
  const withProof = await getAssetWithProof(das, publicKey(asset), { truncateCanopy: true });
  const tree = await getConnection().getAccountInfo(new PublicKey(withProof.merkleTree), 'confirmed');
  if (!tree) throw new ExternalError("Couldn't read this NFT's tree. Try again in a moment.");
  const v2 = tree.owner.toBase58() === MPL_ACCOUNT_COMPRESSION;
  const builder = v2
    ? bubblegumTransferV2(das, {
        ...withProof,
        payer: noop(payer),
        authority: noop(from),
        leafOwner: publicKey(from),
        newLeafOwner: publicKey(to),
        merkleTree: publicKey(withProof.merkleTree),
        coreCollection: publicKey(info.collection),
      })
    : bubblegumTransfer(das, {
        ...withProof,
        leafOwner: noop(from),
        leafDelegate: publicKey(withProof.leafDelegate),
        newLeafOwner: publicKey(to),
        merkleTree: publicKey(withProof.merkleTree),
      });
  return { ixs: builder.getInstructions().map(toWeb3JsInstruction), computeUnits: 250_000, lookupTables: [] };
}

/**
 * The royalty a sale of this NFT pays, read from the chain: { bps, payouts: [{ wallet, pct }] }.
 * Core: the Royalties plugin (the asset's own, or its collection's). Token Metadata and compressed:
 * the seller fee and creator shares in the NFT's metadata. Creators with a 0% share get nothing.
 */
export async function externalRoyalty(asset) {
  const raw = await rawAsset(asset);
  const info = classify(raw);
  let bps = 0;
  let creators = [];
  if (info.standard === 'core') {
    const a = await fetchCoreAsset(getUmi(), publicKey(asset));
    if (a.royalties) {
      bps = Number(a.royalties.basisPoints ?? 0);
      creators = (a.royalties.creators ?? []).map((c) => ({ wallet: c.address.toString(), pct: Number(c.percentage) }));
    }
  } else {
    bps = Number(raw.royalty?.basis_points ?? 0);
    creators = (raw.creators ?? []).map((c) => ({ wallet: String(c.address), pct: Number(c.share) }));
  }
  const payouts = creators.filter((c) => Number.isInteger(c.pct) && c.pct > 0 && c.wallet).sort((a, b) => b.pct - a.pct);
  bps = Number.isFinite(bps) ? Math.min(10000, Math.max(0, Math.round(bps))) : 0;
  // Both programs make shares add up to 100; anything else is broken data, not something to pay out.
  if (payouts.reduce((s, c) => s + c.pct, 0) > 100) return { bps: 0, payouts: [] };
  // A royalty with nobody to pay it to can't be paid.
  return payouts.length && bps > 0 ? { bps, payouts } : { bps: 0, payouts: [] };
}
