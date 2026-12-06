import { publicKey } from '@metaplex-foundation/umi';
import { fetchAsset, fetchAssetsByOwner } from '@metaplex-foundation/mpl-core';
import { query } from './db';
import { getUmi } from './umi';
import { assetById, DasError, ownerAssets, ownerCollectionNfts } from './das';

/*
 * Reads Candybook NFTs straight from the chain (Metaplex Core accounts) plus their metadata JSON.
 * No NFT index needed, so it works the same on devnet and mainnet.
 */

export class NftError extends Error {}

const jsonCache = new Map(); // uri -> { at, value }
const JSON_TTL = 10 * 60_000;

async function metadata(uri) {
  const hit = jsonCache.get(uri);
  if (hit && Date.now() - hit.at < JSON_TTL) return hit.value;
  let value = null;
  try {
    const res = await fetch(uri, { signal: AbortSignal.timeout(8000) });
    if (res.ok) value = await res.json();
  } catch {
    value = null;
  }
  jsonCache.set(uri, { at: Date.now(), value });
  return value;
}

const collectionOf = (a) => (a.updateAuthority?.type === 'Collection' ? a.updateAuthority.address.toString() : null);

async function view(a, collectionsByAddress) {
  const json = await metadata(a.uri);
  const col = collectionsByAddress?.get(collectionOf(a)) ?? null;
  return {
    id: a.publicKey.toString(),
    name: a.name || json?.name || '',
    image: json?.image ?? json?.properties?.files?.[0]?.uri ?? null,
    description: json?.description ?? null,
    attributes: Array.isArray(json?.attributes) ? json.attributes : [],
    owner: a.owner.toString(),
    collection: collectionOf(a),
    collectionName: col?.name ?? '',
    slug: col?.slug ?? null,
  };
}

/** Collections with a page on Candybook: launches, and third-party collections already on the marketplace. */
async function ourCollections() {
  const rows = await query(
    "SELECT collection_address, name, slug, external FROM collections WHERE collection_address IS NOT NULL AND status IN ('LIVE', 'ENDING', 'CLOSED', 'EXTERNAL')"
  );
  return new Map(rows.map((r) => [r.collection_address, { name: r.name, slug: r.slug, external: Boolean(Number(r.external)) }]));
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]);
      }
    })
  );
  return out;
}

/**
 * NFTs a wallet holds, newest first: from one collection (`onlyCollection`), from Candybook collections,
 * or with `all` every NFT from a verified collection (third-party ones too, which can be listed on the
 * marketplace). `thirdParty` marks NFTs whose collection wasn't launched on Candybook.
 */
export async function walletNfts(owner, onlyCollection, { all = false } = {}) {
  const cols = await ourCollections();
  // The NFT index sees every standard (Core, Legacy, compressed); without it, read Core NFTs directly.
  try {
    if (all && !onlyCollection) {
      const found = await ownerCollectionNfts(owner);
      return found.map(({ collectionMetaName, ...n }) => {
        const col = cols.get(n.collection);
        return { ...n, owner, collectionName: col?.name || collectionMetaName || '', slug: col?.slug ?? null, thirdParty: !col || col.external };
      });
    }
    const wanted = onlyCollection ? [onlyCollection] : [...cols.keys()].filter((a) => !cols.get(a).external);
    const found = wanted.length ? await ownerAssets(owner, wanted) : [];
    return found.map((n) => ({ ...n, owner, collectionName: cols.get(n.collection)?.name ?? '', slug: cols.get(n.collection)?.slug ?? null, thirdParty: Boolean(cols.get(n.collection)?.external) }));
  } catch (e) {
    if (!(e instanceof DasError)) throw e;
  }
  const assets = await fetchAssetsByOwner(getUmi(), publicKey(owner), { skipDerivePlugins: true });
  const ours = assets.filter((a) => {
    const c = collectionOf(a);
    return c && cols.has(c) && !cols.get(c).external && (!onlyCollection || c === onlyCollection);
  });
  return mapLimit(ours.slice(0, 300), 8, (a) => view(a, cols));
}

/** One NFT by address. */
export async function nftByAddress(address) {
  try {
    const n = await assetById(address);
    const cols = await ourCollections();
    if (n.jsonUri && (!n.image || !n.attributes.length)) {
      const json = await metadata(n.jsonUri);
      n.image = n.image ?? json?.image ?? null;
      if (!n.attributes.length && Array.isArray(json?.attributes)) n.attributes = json.attributes;
      n.description = n.description ?? json?.description ?? null;
    }
    return { ...n, collectionName: cols.get(n.collection)?.name ?? '', slug: cols.get(n.collection)?.slug ?? null };
  } catch (e) {
    if (!(e instanceof DasError)) throw e;
  }
  let a;
  try {
    a = await fetchAsset(getUmi(), publicKey(address), { skipDerivePlugins: true });
  } catch {
    throw new NftError("This NFT wasn't found on this network");
  }
  return view(a, await ourCollections());
}
