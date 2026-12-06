import { randomUUID } from 'node:crypto';
import { query } from './db';
import { rawAsset } from './das';
import { ExternalError, classify, externalRoyalty } from './standards/external';

/*
 * Third-party collections on the marketplace. A collection that wasn't launched on Candybook gets a
 * collections row (status 'EXTERNAL', external = 1) the first time one of its NFTs is listed, offered
 * on or opened, so it has a page, a floor, offers and activity like any other collection. Its name and
 * picture come from the collection's on-chain metadata. Royalties are not taken from this row: every
 * sale reads them from the NFT itself (see externalRoyalty).
 */

const slugify = (s) =>
  String(s)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30) || 'collection';

const chars = (s, n) => Array.from(String(s ?? '').trim()).slice(0, n).join('');
const httpUrl = (u, max) => (typeof u === 'string' && /^https?:\/\//i.test(u) && u.length <= max ? u : null);

/** Name, symbol, picture, description and website of a collection, from the NFT's index entry or the collection's own. */
async function collectionMeta(nftRaw, address) {
  const g = nftRaw.grouping?.find((x) => x.group_key === 'collection' && x.group_value === address);
  const m = g?.collection_metadata ?? {};
  let name = m.name;
  let image = m.image;
  let description = m.description;
  let symbol = m.symbol;
  let website = m.external_url;
  if (!name || !image) {
    const col = await rawAsset(address).catch(() => null);
    const md = col?.content?.metadata ?? {};
    name ||= md.name;
    image ||= col?.content?.links?.image ?? col?.content?.files?.[0]?.uri;
    description ||= md.description;
    symbol ||= md.symbol;
    website ||= col?.content?.links?.external_url;
  }
  return {
    name: chars(name, 32) || `Collection ${address.slice(0, 4)}…${address.slice(-4)}`,
    symbol: chars(symbol, 10),
    image: httpUrl(image, 300),
    description: description ? chars(description, 2000) : null,
    website: httpUrl(website, 200),
  };
}

/**
 * The marketplace row for the third-party collection of an NFT (`nftRaw` is its index entry), created
 * the first time it's needed. Throws ExternalError when the NFT can't be traded, or when its collection
 * is a Candybook launch that isn't live yet.
 */
export async function ensureExternal(nftRaw) {
  const info = classify(nftRaw);
  const address = info.collection;
  const find = async () => (await query('SELECT * FROM collections WHERE collection_address = ? ORDER BY external ASC, created_at ASC LIMIT 1', [address]))[0] ?? null;
  const existing = await find();
  if (existing) {
    if (!Number(existing.external)) throw new ExternalError("This collection is launching on Candybook and can't be traded until it's live");
    return existing;
  }
  const meta = await collectionMeta(nftRaw, address);
  const royalty = await externalRoyalty(nftRaw.id).catch(() => ({ bps: 0 }));
  // A fixed slug for each collection, so two requests at once can't make two rows: the second insert is
  // ignored (the slug is unique) and both read the same row back.
  const slugs = [`${slugify(meta.name)}-${address.slice(0, 8).toLowerCase()}`, `${slugify(meta.name)}-${address.toLowerCase()}`];
  for (const slug of slugs) {
    await query(
      `INSERT IGNORE INTO collections
         (id, slug, creator_user_id, creator_wallet, name, symbol, description, website, royalty_bps, start_at, end_at, image_url,
          status, collection_address, standard, external, live_at)
       VALUES (?, ?, 0, '', ?, ?, ?, ?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP(), ?, 'EXTERNAL', ?, ?, 1, UTC_TIMESTAMP())`,
      [randomUUID(), slug, meta.name, meta.symbol, meta.description, meta.website, royalty.bps, meta.image, address, info.standard]
    );
    const row = await find();
    if (row) {
      if (!Number(row.external)) throw new ExternalError("This collection is launching on Candybook and can't be traded until it's live");
      return row;
    }
  }
  throw new ExternalError("Couldn't set up this collection. Try again in a moment.");
}
