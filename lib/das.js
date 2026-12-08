import { cluster, serverConfig } from './config';

/*
 * Digital Asset Standard (DAS) reads: who holds what. Needs an RPC that supports DAS (Helius does,
 * on devnet and mainnet). Set DAS_RPC_URL if your main RPC doesn't.
 */

export class DasError extends Error {}

async function das(method, params) {
  const url = process.env.DAS_RPC_URL || serverConfig().rpcUrl;
  const urlNet = /devnet/i.test(url) ? 'devnet' : /mainnet/i.test(url) ? 'mainnet' : null;
  if (urlNet && urlNet !== cluster) throw new DasError(`DAS_RPC_URL points at ${urlNet} but the app runs on ${cluster}. Use a ${cluster} URL.`);
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 'cb', method, params }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new DasError("Couldn't reach the NFT index. Try again.");
  }
  const data = await res.json().catch(() => null);
  if (!data || data.error) {
    const msg = String(data?.error?.message ?? res.status);
    if (/method not found|not supported|-32601/i.test(msg)) throw new DasError('NFT lookups need a DAS-enabled RPC (set DAS_RPC_URL, e.g. Helius)');
    throw new DasError("Couldn't read NFT holdings. Try again.");
  }
  return data.result;
}

/** Does `owner` hold at least one NFT from `collection`? */
export async function holdsCollection(owner, collection) {
  const r = await das('searchAssets', { ownerAddress: owner, grouping: ['collection', collection], page: 1, limit: 1, burnt: false });
  return (r?.total ?? r?.items?.length ?? 0) > 0;
}

/** One asset (any standard: Core, Legacy or compressed). */
export async function assetById(id) {
  return slim(await das('getAsset', { id }), true);
}

/** The usual NFT fields (name, image, collection, owner, frozen…) from a raw index entry. */
export const assetView = (a) => slim(a, true);

/** One asset exactly as the index returns it (standard, royalty, creators, compression, token info). */
export async function rawAsset(id) {
  return das('getAsset', { id, displayOptions: { showCollectionMetadata: true } });
}

/** Kinds of index entries that are NFTs the marketplace can trade (compressed ones are told apart by their compression flag). */
const NFT_INTERFACES = new Set(['MplCoreAsset', 'ProgrammableNFT', 'V1_NFT', 'V1_PRINT', 'LEGACY_NFT']);

/**
 * Every NFT `owner` holds that belongs to a verified collection (any standard), up to 10,000, with the
 * collection's name when the index knows it. Used for the wallet's own NFT list, where third-party NFTs
 * can be listed too.
 */
export async function ownerCollectionNfts(owner) {
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const r = await das('getAssetsByOwner', { ownerAddress: owner, page, limit: 1000, displayOptions: { showCollectionMetadata: true } });
    const items = r?.items ?? [];
    for (const a of items) {
      if (a.burnt) continue;
      if (!a.compression?.compressed && !NFT_INTERFACES.has(String(a.interface ?? ''))) continue;
      const g = a.grouping?.find((x) => x.group_key === 'collection' && x.group_value);
      if (!g || g.verified === false) continue;
      out.push({ ...slim(a), collectionMetaName: g.collection_metadata?.name ?? '' });
    }
    if (items.length < 1000) break;
  }
  return out;
}

function slim(a, full = false) {
  const files = a.content?.files ?? [];
  return {
    id: a.id,
    name: a.content?.metadata?.name ?? '',
    image: a.content?.links?.image ?? files.find((f) => /^image\//.test(f.mime ?? ''))?.uri ?? files[0]?.uri ?? null,
    // Only a verified collection counts (an unverified one is just a claim anyone can make).
    collection: a.grouping?.find((g) => g.group_key === 'collection' && g.verified !== false)?.group_value ?? null,
    attributes: a.content?.metadata?.attributes ?? [],
    ...(full
      ? { owner: a.ownership?.owner ?? null, frozen: Boolean(a.ownership?.frozen), compressed: Boolean(a.compression?.compressed), description: a.content?.metadata?.description ?? null, jsonUri: a.content?.json_uri ?? null }
      : {}),
  };
}

/** NFTs `owner` holds from one collection (up to 1000). */
export async function ownerAssetsInCollection(owner, collection) {
  const r = await das('searchAssets', { ownerAddress: owner, grouping: ['collection', collection], page: 1, limit: 1000, burnt: false });
  return (r?.items ?? []).map(slim);
}

/** NFTs `owner` holds, limited to the given collections. */
export async function ownerAssets(owner, collections) {
  const wanted = new Set(collections);
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const r = await das('getAssetsByOwner', { ownerAddress: owner, page, limit: 1000 });
    const items = r?.items ?? [];
    for (const a of items) {
      const s = slim(a);
      if (s.collection && wanted.has(s.collection)) out.push(s);
    }
    if (items.length < 1000) break;
  }
  return out;
}

/**
 * Every NFT minted in a collection so far, by name: Map(name -> asset id). Read from the NFT index, so it
 * covers every standard and every way of minting (Candy Machine mints don't say which item they got).
 */
export async function mintedByName(collection) {
  const out = new Map();
  for (let page = 1; page <= 100; page++) {
    const r = await das('getAssetsByGroup', { groupKey: 'collection', groupValue: collection, page, limit: 1000 });
    const items = r?.items ?? [];
    for (const a of items) {
      const name = a.content?.metadata?.name;
      if (!a.burnt && name && !out.has(name)) out.set(name, a.id);
    }
    if (items.length < 1000) break;
  }
  return out;
}

/** Every live NFT of a collection: [{ id, name, owner }] (burned ones left out). */
export async function collectionAssets(collection) {
  const out = [];
  for (let page = 1; page <= 100; page++) {
    const r = await das('getAssetsByGroup', { groupKey: 'collection', groupValue: collection, page, limit: 1000 });
    const items = r?.items ?? [];
    for (const a of items) if (!a.burnt && a.ownership?.owner) out.push({ id: a.id, name: a.content?.metadata?.name ?? '', owner: a.ownership.owner });
    if (items.length < 1000) break;
  }
  return out;
}

/** Every holder of a collection with how many they hold: [{ wallet, count }], most first. */
export async function collectionHolders(collection) {
  const counts = new Map();
  for (let page = 1; page <= 200; page++) {
    const r = await das('getAssetsByGroup', { groupKey: 'collection', groupValue: collection, page, limit: 1000 });
    const items = r?.items ?? [];
    for (const a of items) {
      if (a.burnt) continue;
      const w = a.ownership?.owner;
      if (w) counts.set(w, (counts.get(w) ?? 0) + 1);
    }
    if (items.length < 1000) break;
  }
  return [...counts].map(([wallet, count]) => ({ wallet, count })).sort((a, b) => b.count - a.count);
}

/** A few NFTs of a collection exactly as the index returns them (newest-first order isn't guaranteed). */
export async function sampleOfCollection(collection, limit = 5) {
  const r = await das('getAssetsByGroup', { groupKey: 'collection', groupValue: collection, page: 1, limit, displayOptions: { showCollectionMetadata: true } });
  return (r?.items ?? []).filter((a) => !a.burnt);
}
