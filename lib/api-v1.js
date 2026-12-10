import { query } from './db';
import { NameError, toWallet } from './sns';
import { ApiError, accountPlan, limitsOf } from './api-keys';
import { getBySlug, getPhases, phaseState, publicView, loadPhases } from './collections';
import {
  MarketError,
  changePrice,
  cleanTraits,
  collectionMarket,
  marketHistory,
  marketLog,
  marketOverview,
  myMarket,
  nftMarket,
  parseTraitFilter,
  prepareAccept,
  prepareBulkList,
  prepareBuy,
  prepareBuySet,
  prepareCancelOffer,
  prepareDelist,
  prepareList,
  prepareOffer,
  prepareSweep,
  submitTrade as submitMarketTrade,
} from './market';
import { PoolError, poolItems, poolState, prepareBuy as poolBuy, preparePoolSweep as poolSweep, prepareSell as poolSell, submitTrade as submitPoolTrade } from './pool';
import { MintError, eligibilityFor, prepareMint, prepareMintBatch, prepareMintSweep, submitMint } from './mint';
import { availableItems } from './items';
import { recentMints } from './recent-mints';
import { floorPlan } from './floor';
import { nameLike } from './paging.mjs';
import { nftByAddress, walletNfts } from './nfts';
import { ensureRarity } from './rarity';
import { getPrices } from './price';
import { getSettings } from './settings';
import { getTokenMeta } from './token-market';
import { isAddress } from './collection-rules.mjs';
import { isWalletAddress } from './solana';

/*
 * Candybook public API, version 1. Every route is listed here once: the request handler runs it,
 * and the docs (docs.candybook.fun/api) are generated from the same list, so they can't drift apart.
 *
 * Read routes work on every plan. Trade routes (trade: true) need Builder or Pro: they build
 * transactions for the API key owner's wallet to sign, which are then sent back to POST /tx/submit.
 */

const LAUNCHED = "status IN ('LIVE', 'ENDING', 'CLOSED') AND suspended = 0";

function paging(q, def = 20) {
  const page = Math.max(1, Math.min(10_000, Number.parseInt(q.get('page') ?? '1', 10) || 1));
  const limit = Math.max(1, Math.min(100, Number.parseInt(q.get('limit') ?? String(def), 10) || def));
  return { page, limit };
}

async function collectionOr404(slug) {
  const c = await getBySlug(String(slug).slice(0, 80));
  // EXTERNAL: third-party collections on the marketplace (listed by the marketplace overview, tradable here too).
  if (!c || !['LIVE', 'ENDING', 'CLOSED', 'EXTERNAL'].includes(c.status) || c.suspended) throw new ApiError('Collection not found', 404);
  return c;
}

const needAddress = (v, what = 'address') => {
  if (!isAddress(String(v ?? ''))) throw new ApiError(`Not a valid ${what}`);
  return String(v);
};
/** A wallet address, or a Solana name (devswitch.sol) resolved to its wallet. */
const needWallet = async (v) => {
  let w = String(v ?? '');
  try {
    w = await toWallet(decodeURIComponent(w));
  } catch (e) {
    if (e instanceof NameError) throw new ApiError(e.message);
    throw e;
  }
  if (!isWalletAddress(w)) throw new ApiError('Not a valid wallet address or .sol name');
  return w;
};
const str = (v, max = 64) => (typeof v === 'string' ? v.slice(0, max) : '');

/** The key owner, for trade routes: trades are always for their own signed-in wallet. */
async function owner(ctx) {
  const [u] = await query('SELECT id, wallet_address FROM users WHERE id = ?', [ctx.userId]);
  if (!u || !isWalletAddress(u.wallet_address)) throw new ApiError("This key's account has no wallet yet. Sign in to Candybook once.", 403);
  return u;
}

/** The key owner when they have a wallet (for quotes that depend on it), else null. */
async function ownerOrNull(ctx) {
  const [u] = await query('SELECT id, wallet_address FROM users WHERE id = ?', [ctx.userId]);
  return u && isWalletAddress(u.wallet_address) ? u : null;
}

/** A collection that mints on Candybook right now (not a third-party one). */
async function mintingOr404(slug) {
  const c = await collectionOr404(slug);
  if (c.external) throw new ApiError('This collection was launched somewhere else: it has no Candybook mint', 404);
  return c;
}

/** The phase to mint in: the one asked for, or the cheapest live phase the wallet can mint in now. */
async function mintPhase(u, c, asked) {
  if (asked != null && asked !== '') {
    const n = Number(asked);
    if (!Number.isInteger(n) || n < 0) throw new ApiError('phase must be a phase number (see GET /collections/:slug)');
    return n;
  }
  const live = new Map((await getPhases(c.id)).filter((p) => phaseState(p) === 'live').map((p) => [p.idx, p]));
  const ok = (await eligibilityFor(u, c.id)).filter((e) => e.ok && live.has(e.idx)).sort((a, b) => Number(live.get(a.idx).price_cents) - Number(live.get(b.idx).price_cents));
  if (!ok.length) throw new ApiError('There is no live phase you can mint in right now. See GET /collections/:slug/eligibility', 400);
  return ok[0].idx;
}

/** 1..max from a body value (default 1). */
const countOf = (v, max = 25) => {
  const n = v == null ? 1 : Number(v);
  if (!Number.isInteger(n) || n < 1) throw new ApiError(`count must be a whole number from 1 to ${max}`);
  return Math.min(max, n);
};

const P = (name, desc, extra = {}) => ({ name, in: 'path', type: 'string', required: true, desc, ...extra });
const Q = (name, desc, extra = {}) => ({ name, in: 'query', type: 'string', desc, ...extra });
const B = (name, desc, extra = {}) => ({ name, in: 'body', type: 'string', desc, ...extra });
const PAGE = [Q('page', 'Page number, from 1', { type: 'integer' }), Q('limit', 'Results per page, 1-100 (default 20)', { type: 'integer' })];

export const ROUTES = [
  // ── platform ──
  {
    method: 'GET',
    path: '/status',
    returns: '{ ok, version, plan, planUntil, limits: { perMin, perDay, trade, keys }, time }',
    group: 'Platform',
    summary: 'API status, your plan and your limits.',
    run: async (ctx) => {
      const { plan, until } = await accountPlan(ctx.userId);
      return { ok: true, version: 1, plan, planUntil: until, limits: limitsOf(plan), time: new Date().toISOString() };
    },
  },
  {
    method: 'GET',
    path: '/prices',
    returns: '{ token: { symbol, mint, decimals, usd }, sol: { usd }, fees: { feePct, holderFeePct, holderThresholdUsd, launchFeeUsd } }',
    group: 'Platform',
    summary: 'Live $CANDYBOOK and SOL prices in USD, and the current fees.',
    run: async () => {
      const [p, s, meta] = await Promise.all([getPrices(), getSettings(), getTokenMeta()]);
      return {
        token: { symbol: meta.symbol, mint: meta.mint, decimals: meta.decimals, usd: p.token },
        sol: { usd: p.sol },
        fees: { feePct: s.feeBps / 100, holderFeePct: s.holderFeeBps / 100, holderThresholdUsd: s.holderThresholdUsd, launchFeeUsd: s.launchFeeUsd },
      };
    },
  },

  // ── collections ──
  {
    method: 'GET',
    path: '/collections',
    returns: '{ page, limit, total, collections: [Collection] } where Collection = { id, slug, name, symbol, description, website, x, links, image, banner, status, standard, mintMode, pricing, priceUsd, curveStartUsd, curveStepPct, supply, minted, phase, phases, maxPerWallet, startAt, endAt, royaltyPct, referralPct, creator, collectionAddress, candyMachine, hidden, revealed, escrow, verified, featured, endedReason }',
    group: 'Collections',
    summary: 'Launched collections (live, closing and ended), newest first.',
    params: [Q('status', 'live, ending or closed'), Q('q', 'Search by name'), Q('verified', 'true for verified collections only'), ...PAGE],
    run: async (ctx) => {
      const { page, limit } = paging(ctx.query);
      const where = [LAUNCHED];
      const args = [];
      const status = { live: 'LIVE', ending: 'ENDING', closed: 'CLOSED' }[ctx.query.get('status') ?? ''];
      if (status) (where.push('status = ?'), args.push(status));
      const q = str(ctx.query.get('q') ?? '', 60).trim();
      if (q) (where.push('name LIKE ?'), args.push(`%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`));
      if (ctx.query.get('verified') === 'true') where.push('verified = 1');
      const w = where.join(' AND ');
      const [[{ n }], rows] = await Promise.all([
        query(`SELECT COUNT(*) AS n FROM collections WHERE ${w}`, args),
        query(`SELECT * FROM collections WHERE ${w} ORDER BY live_at DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`, args),
      ]);
      const phases = await loadPhases(rows.map((r) => r.id));
      return { page, limit, total: Number(n), collections: rows.map((r) => publicView(r, phases.get(r.id))) };
    },
  },
  {
    method: 'GET',
    path: '/collections/:slug',
    returns: '{ collection: Collection } (fields as in GET /collections)',
    group: 'Collections',
    summary: 'One collection: details, phases, supply and minted count.',
    params: [P('slug', 'The collection slug (from its page URL /c/<slug>)')],
    run: async (ctx) => {
      const c = await collectionOr404(ctx.params.slug);
      return { collection: publicView(c, await getPhases(c.id)) };
    },
  },
  {
    method: 'GET',
    path: '/collections/:slug/stats',
    returns: '{ floorUsd, topOfferUsd, listed, inPool, poolBuyUsd, sales, volumeUsd, royaltyPct, supply, minted, history: [{ day, volumeUsd, sales, floorUsd, listed }] }',
    group: 'Collections',
    summary: 'Floor, top offer, listed count, volume, sales, and 30 days of daily floor / volume.',
    params: [P('slug', 'Collection slug')],
    run: async (ctx) => {
      const c = await collectionOr404(ctx.params.slug);
      const [m, history, pool] = await Promise.all([collectionMarket(c, { page: 1, limit: 1 }), marketHistory(c), poolState(c).catch(() => null)]);
      return {
        floorUsd: m.floorUsd,
        topOfferUsd: m.topOfferUsd,
        listed: m.listed,
        inPool: pool?.poolItems ?? 0,
        poolBuyUsd: pool?.buyUsd ?? null,
        sales: m.sales,
        volumeUsd: m.volumeUsd,
        royaltyPct: m.royaltyPct,
        supply: c.supply,
        minted: c.minted,
        history,
      };
    },
  },
  {
    method: 'GET',
    path: '/collections/:slug/listings',
    returns: '{ page, limit, total, listed, floorUsd, listings: [{ id, asset, name, image, usd, rank, seller, busy }] }',
    group: 'Collections',
    summary: 'NFTs listed for sale, with rarity rank. Filter by traits, sort by price or rarity.',
    params: [
      P('slug', 'Collection slug'),
      Q('sort', 'price (default), price-desc, new or rarity'),
      Q('trait', 'Trait filter "Type:Value". Repeat it: values of one type are OR, types are AND.'),
      Q('q', 'Search by NFT name or number (e.g. "#120")'),
      Q('minUsd', 'Only listings at or above this price', { type: 'number' }),
      Q('maxUsd', 'Only listings at or below this price', { type: 'number' }),
      ...PAGE,
    ],
    run: async (ctx) => {
      const c = await collectionOr404(ctx.params.slug);
      const { page, limit } = paging(ctx.query);
      const m = await collectionMarket(c, {
        page,
        limit,
        sort: ctx.query.get('sort') || 'price',
        traits: parseTraitFilter(ctx.query.getAll('trait')),
        q: ctx.query.get('q'),
        minUsd: ctx.query.get('minUsd'),
        maxUsd: ctx.query.get('maxUsd'),
      });
      return { page, limit, total: m.matched, listed: m.listed, floorUsd: m.floorUsd, listings: m.listings.map(({ mine, ...l }) => l) };
    },
  },
  {
    method: 'GET',
    path: '/collections/:slug/offers',
    returns: '{ topOfferUsd, offers: [{ id, asset, wallet, tokens, usdNow, usdThen, quantity, left, traits, expiresAt, busy, createdAt }] }',
    group: 'Collections',
    summary: 'Open collection offers (any NFT from the collection), best first.',
    params: [P('slug', 'Collection slug')],
    run: async (ctx) => {
      const c = await collectionOr404(ctx.params.slug);
      const m = await collectionMarket(c, { page: 1, limit: 1 });
      return { topOfferUsd: m.topOfferUsd, offers: m.offers.map(({ mine, ...o }) => o) };
    },
  },
  {
    method: 'GET',
    path: '/collections/:slug/traits',
    returns: '{ rarity, traits: [{ trait, values: [{ value, count, listed }] }] }',
    group: 'Collections',
    summary: 'Every trait value, how many NFTs have it and how many of those are listed.',
    params: [P('slug', 'Collection slug')],
    run: async (ctx) => {
      const c = await collectionOr404(ctx.params.slug);
      const m = await collectionMarket(c, { page: 1, limit: 1 });
      return { rarity: m.rarity, traits: m.traits };
    },
  },
  {
    method: 'GET',
    path: '/collections/:slug/items',
    returns: '{ page, limit, total, items: [{ index, name, image, attributes: [{ trait_type, value }], rank, score }] } (or { hidden: true, items: [] } before a hidden mint is revealed)',
    group: 'Collections',
    summary: 'Every item in the collection with its traits and rarity rank (hidden until a hidden mint is revealed).',
    params: [P('slug', 'Collection slug'), Q('sort', 'index (default) or rarity'), Q('q', 'Search by name or number (e.g. "#120")'), ...PAGE],
    run: async (ctx) => {
      const c = await collectionOr404(ctx.params.slug);
      if (c.hidden && !c.revealed_at) return { hidden: true, total: c.supply, items: [] };
      await ensureRarity(c).catch(() => false);
      const { page, limit } = paging(ctx.query, 50);
      const order = ctx.query.get('sort') === 'rarity' ? 'rarity_rank IS NULL, rarity_rank ASC' : 'idx ASC';
      const like = nameLike(ctx.query.get('q'));
      const where = `collection_id = ?${like ? ' AND name LIKE ?' : ''}`;
      const args = like ? [c.id, like] : [c.id];
      const [[{ n }], rows] = await Promise.all([
        query(`SELECT COUNT(*) AS n FROM collection_items WHERE ${where}`, args),
        query(
          `SELECT idx, name, image_cdn, attributes, rarity_rank, rarity_score FROM collection_items WHERE ${where} ORDER BY ${order} LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
          args
        ),
      ]);
      return {
        page,
        limit,
        total: Number(n),
        items: rows.map((r) => ({
          index: r.idx,
          name: r.name,
          image: r.image_cdn,
          attributes: typeof r.attributes === 'string' ? JSON.parse(r.attributes) : r.attributes ?? [],
          rank: r.rarity_rank ?? null,
          score: r.rarity_score != null ? Number(r.rarity_score) : null,
        })),
      };
    },
  },
  {
    method: 'GET',
    path: '/collections/:slug/activity',
    returns: '{ total, page, pages, rows: [{ kind, label, asset, name, image, collectionName, slug, verified, usd, from, to, signature, at }] }',
    group: 'Collections',
    summary: "The collection's marketplace activity, newest first.",
    params: [P('slug', 'Collection slug'), Q('kind', 'Comma-separated: list, delist, buy, offer, cancel_offer, accept, expire, auction, bid, cancel_auction'), ...PAGE],
    run: async (ctx) => {
      const c = await collectionOr404(ctx.params.slug);
      const { page, limit } = paging(ctx.query);
      return marketLog({ page, limit, collectionId: c.id, kinds: kindsOf(ctx.query) });
    },
  },
  {
    method: 'GET',
    path: '/collections/:slug/pool',
    returns: '{ startUsd, stepPct, circulating, poolItems, trades, buyUsd, sellTokens, sellUsd, sellNetUsd, reserveTokens, reserveUsd, page, limit, total, items: [{ asset, name, image, rank, busy }] }',
    group: 'Collections',
    summary: 'Bonding-curve pool: current buy price, sell-back value, reserve, and the NFTs it has for sale.',
    params: [
      P('slug', 'Collection slug'),
      Q('sort', 'new (newest in the pool, default), old or rarity'),
      Q('trait', 'Trait filter "Type:Value" (repeatable, as for listings)'),
      Q('q', 'Search by NFT name or number'),
      ...PAGE,
    ],
    run: async (ctx) => {
      const c = await collectionOr404(ctx.params.slug);
      const state = await poolState(c);
      if (!state) throw new ApiError("This collection doesn't have a pool (fixed price)", 404);
      const { page, limit } = paging(ctx.query);
      const items = await poolItems(c.id, page, limit, { sort: ctx.query.get('sort') || 'new', traits: parseTraitFilter(ctx.query.getAll('trait')), q: ctx.query.get('q') });
      return { ...state, page, limit, total: items.total, items: items.items };
    },
  },
  {
    method: 'GET',
    path: '/collections/:slug/mints',
    returns: '{ page, limit, total, mints: [{ asset, name, image, hidden, wallet, at }] } (before a hidden mint is revealed every NFT shows the hidden image)',
    group: 'Collections',
    summary: 'Recently minted: every mint of the collection, newest first, with who minted it and when.',
    params: [P('slug', 'Collection slug'), Q('q', 'Search by NFT name / number, or the start of the minter\'s wallet'), ...PAGE],
    run: async (ctx) => {
      const c = await mintingOr404(ctx.params.slug);
      const { page, limit } = paging(ctx.query, 24);
      const { total, items } = await recentMints(c, { page, limit, q: ctx.query.get('q') });
      return { page, limit, total, mints: items };
    },
  },
  {
    method: 'GET',
    path: '/collections/:slug/available',
    returns: '{ page, limit, total, items: [{ index, name, image, rank }] }',
    group: 'Collections',
    summary: 'The NFTs still free to mint, for collections where buyers pick their NFT. Mint one with POST /tx/mint and its index.',
    params: [
      P('slug', 'Collection slug'),
      Q('sort', 'index (default), rarity (rarest first) or rarity-desc'),
      Q('trait', 'Trait filter "Type:Value" (repeatable)'),
      Q('q', 'Search by name or number'),
      ...PAGE,
    ],
    run: async (ctx) => {
      const c = await mintingOr404(ctx.params.slug);
      if (c.mint_mode !== 'pick') throw new ApiError('This collection mints a random NFT: there is nothing to pick', 400);
      if (c.hidden && !c.revealed_at) return { page: 1, limit: 0, total: Number(c.supply) - Number(c.minted), items: [] };
      const { page, limit } = paging(ctx.query, 50);
      const sort = { index: 'idx', rarity: 'rarity', 'rarity-desc': 'rarity-desc' }[ctx.query.get('sort') ?? 'index'] ?? 'idx';
      const r = await availableItems(c.id, page, limit, { sort, traits: parseTraitFilter(ctx.query.getAll('trait')), q: ctx.query.get('q') });
      return { page, limit, total: r.total, items: r.items.map((i) => ({ index: i.idx, name: i.name, image: i.image, rank: i.rank })) };
    },
  },
  {
    method: 'GET',
    path: '/collections/:slug/floor',
    returns: '{ available, count, listings, pool, mint, phase, totalUsd, fromUsd, toUsd }',
    group: 'Collections',
    summary: "Buy-floor quote: the cheapest way to get `count` NFTs right now from holder listings, the pool and the mint, and what it costs (before fees). Mint numbers use your wallet's phase access and limits.",
    params: [P('slug', 'Collection slug'), Q('count', 'How many (default 1)', { type: 'integer' })],
    run: async (ctx) => {
      const c = await collectionOr404(ctx.params.slug);
      return floorPlan(await ownerOrNull(ctx), c, ctx.query.get('count') ?? 1);
    },
  },
  {
    method: 'GET',
    path: '/collections/:slug/eligibility',
    returns: '{ wallet, phases: [{ idx, ok, reason, limit, minted }] }',
    group: 'Collections',
    summary: "Whether your wallet (the API key owner's) can mint in each live or upcoming phase, its limit and how many it has minted.",
    params: [P('slug', 'Collection slug')],
    run: async (ctx) => {
      const c = await mintingOr404(ctx.params.slug);
      const u = await owner(ctx);
      return { wallet: u.wallet_address, phases: await eligibilityFor(u, c.id) };
    },
  },

  // ── NFTs and wallets ──
  {
    method: 'GET',
    path: '/nfts/:address',
    returns: '{ nft: NFT (as in /wallets/:wallet/nfts), market: { tradable, collectionId, collectionName, slug, verified, royaltyPct, rarity: { rank, of }, owner, listing: { id, usd, seller, busy } | null, offers: [Offer], collectionOffers: [Offer], sales: [{ usd, buyer, seller, at, signature }], poolSale: { usd, busy } | null, pool } } where Offer = { id, asset, wallet, tokens, usdNow, usdThen, quantity, left, traits, expiresAt, busy, createdAt }',
    group: 'NFTs & wallets',
    summary: 'One NFT: metadata, owner, rarity, listing, offers on it, best collection offers, past sales, pool price.',
    params: [P('address', 'NFT (asset / mint) address')],
    run: async (ctx) => {
      const address = needAddress(ctx.params.address, 'NFT address');
      const [nft, market] = await Promise.all([nftByAddress(address).catch(() => null), nftMarket(address)]);
      if (!nft) throw new ApiError('NFT not found', 404);
      return { nft, market };
    },
  },
  {
    method: 'GET',
    path: '/wallets/:wallet/nfts',
    returns: '{ wallet, nfts: [NFT] } where NFT = { id, name, image, description, attributes: [{ trait_type, value }], owner, collection, collectionName, slug }',
    group: 'NFTs & wallets',
    summary: 'Candybook NFTs a wallet holds (listed ones are held by the marketplace, see /wallets/:wallet/market).',
    params: [P('wallet', 'Wallet address'), Q('collection', 'Only this collection (its slug)')],
    run: async (ctx) => {
      const wallet = await needWallet(ctx.params.wallet);
      const slug = ctx.query.get('collection');
      const c = slug ? await collectionOr404(slug) : null;
      return { wallet, nfts: await walletNfts(wallet, c?.collection_address) };
    },
  },
  {
    method: 'GET',
    path: '/wallets/:wallet/market',
    returns: '{ wallet, listings: [{ id, asset, name, image, usd, busy, collectionName, slug }], offers: [Offer + { collectionName, slug, nftName }], received: [Offer + { collectionName, slug, collectionAddress, nftName }] }',
    group: 'NFTs & wallets',
    summary: "A wallet's active listings, its open offers, and offers it can accept.",
    params: [P('wallet', 'Wallet address')],
    run: async (ctx) => {
      const wallet = await needWallet(ctx.params.wallet);
      return { wallet, ...(await myMarket({ wallet_address: wallet })) };
    },
  },
  {
    method: 'GET',
    path: '/wallets/:wallet/activity',
    returns: '{ total, page, pages, rows: [{ kind, label, asset, name, image, collectionName, slug, verified, usd, from, to, signature, at }] }',
    group: 'NFTs & wallets',
    summary: "A wallet's marketplace activity (as buyer, seller, lister or offerer), newest first.",
    params: [P('wallet', 'Wallet address'), Q('kind', 'Comma-separated kinds (see /activity)'), ...PAGE],
    run: async (ctx) => {
      const wallet = await needWallet(ctx.params.wallet);
      const { page, limit } = paging(ctx.query);
      return marketLog({ page, limit, wallet, kinds: kindsOf(ctx.query) });
    },
  },

  // ── marketplace ──
  {
    method: 'GET',
    path: '/market',
    returns: '{ total, page, pages, totals: { listed, sales, volumeUsd }, collections: [{ slug, name, image, verified, minted, floorUsd, floorSource, minting, topOfferUsd, listed, inPool, volumeUsd, sales }], symbol, latest: [{ id, asset, name, image, usd, busy, collectionName, slug, verified }] }',
    group: 'Marketplace',
    summary: 'Marketplace totals and the collections with something for sale (listings, pool NFTs or a live mint). floorSource is "mint" when minting is the cheapest way in.',
    params: [Q('sort', 'volume (default), floor, listed or new'), Q('q', 'Search by name'), ...PAGE],
    run: async (ctx) => {
      const { page, limit } = paging(ctx.query);
      const { latest, ...rest } = await marketOverview({ page, limit, sort: ctx.query.get('sort') || 'volume', q: ctx.query.get('q') || '' });
      return { ...rest, latest: latest.map(({ mine, ...l }) => l) };
    },
  },
  {
    method: 'GET',
    path: '/activity',
    returns: '{ total, page, pages, rows: [{ kind, label, asset, name, image, collectionName, slug, verified, usd, from, to, signature, at }] }',
    group: 'Marketplace',
    summary: 'Every marketplace transaction across Candybook, newest first.',
    params: [Q('kind', 'Comma-separated: list, delist, buy, offer, cancel_offer, accept, expire, auction, bid, cancel_auction'), ...PAGE],
    run: async (ctx) => {
      const { page, limit } = paging(ctx.query);
      return marketLog({ page, limit, kinds: kindsOf(ctx.query) });
    },
  },

  // ── trading (Builder / Pro) ──
  {
    method: 'POST',
    path: '/tx/list',
    group: 'Trading',
    trade: true,
    returns: '{ id, transaction (base64, sign with your wallet), summary } — then POST /tx/submit',
    summary: 'List one of your NFTs for a USD price (paid in $CANDYBOOK at the live price when it sells).',
    params: [B('asset', 'NFT address', { required: true }), B('usd', 'Price in USD (0.50 to 1,000,000)', { type: 'number', required: true })],
    run: async (ctx) => prepareList(await owner(ctx), { asset: needAddress(ctx.body.asset, 'NFT address'), usd: ctx.body.usd }),
  },
  {
    method: 'POST',
    path: '/tx/list-many',
    group: 'Trading',
    trade: true,
    returns: '{ batch: [{ id, transaction, summary }] } — sign and POST /tx/submit each one',
    summary: 'List up to 10 NFTs at once. Returns a batch: sign and submit each transaction.',
    params: [B('items', 'Array of { asset, usd }', { type: 'array', required: true })],
    run: async (ctx) => prepareBulkList(await owner(ctx), { items: Array.isArray(ctx.body.items) ? ctx.body.items.slice(0, 10) : [] }),
  },
  {
    method: 'POST',
    path: '/tx/change-price',
    group: 'Trading',
    trade: true,
    returns: '{ listing } — the updated listing; nothing to sign',
    summary: 'Change the price of your listing. No transaction to sign.',
    params: [B('listingId', 'Listing id', { required: true }), B('usd', 'New price in USD', { type: 'number', required: true })],
    run: async (ctx) => changePrice(await owner(ctx), str(ctx.body.listingId), ctx.body.usd),
  },
  {
    method: 'POST',
    path: '/tx/delist',
    group: 'Trading',
    trade: true,
    returns: '{ id, transaction (base64, sign with your wallet), summary } — then POST /tx/submit',
    summary: 'Cancel your listing: the NFT comes back to your wallet.',
    params: [B('listingId', 'Listing id', { required: true })],
    run: async (ctx) => prepareDelist(await owner(ctx), str(ctx.body.listingId)),
  },
  {
    method: 'POST',
    path: '/tx/buy',
    group: 'Trading',
    trade: true,
    returns: '{ id, transaction (base64, sign with your wallet), summary } — then POST /tx/submit',
    summary: 'Buy a listed NFT.',
    params: [B('listingId', 'Listing id', { required: true })],
    run: async (ctx) => prepareBuy(await owner(ctx), str(ctx.body.listingId)),
  },
  {
    method: 'POST',
    path: '/tx/sweep',
    group: 'Trading',
    trade: true,
    returns: '{ batch: [{ id, transaction, summary }] } — sign and POST /tx/submit each one',
    summary: 'Buy up to 25 listings of a collection per call (call again for more): the cheapest, rarest or newest, optionally only with certain traits and under a max price. Returns a batch.',
    params: [
      B('collection', 'Collection slug', { required: true }),
      B('count', '1 to 25', { type: 'integer', required: true }),
      B('sort', 'price (cheapest first, default), rarity (rarest first) or new (newest listed)'),
      B('traits', 'Only NFTs with these traits: { "Type": ["Value", ...] } (values of one type are OR, types are AND)', { type: 'object' }),
      B('maxUsd', 'Skip listings above this price', { type: 'number' }),
    ],
    run: async (ctx) => {
      const c = await collectionOr404(ctx.body.collection);
      return prepareSweep(await owner(ctx), { collectionId: c.id, count: ctx.body.count, maxUsd: ctx.body.maxUsd, sort: str(ctx.body.sort ?? 'price', 10), traits: cleanTraits(ctx.body.traits) });
    },
  },
  {
    method: 'POST',
    path: '/tx/offer',
    group: 'Trading',
    trade: true,
    returns: '{ id, transaction (base64, sign with your wallet), summary } — then POST /tx/submit',
    summary: 'Offer on one NFT (asset) or on any NFT of a collection (collection + quantity). The offer is locked until accepted, cancelled or expired.',
    params: [
      B('asset', 'NFT address (for an offer on one NFT)'),
      B('collection', 'Collection slug (for a collection offer)'),
      B('usd', 'Offer per NFT in USD', { type: 'number', required: true }),
      B('days', '1, 7 (default) or 30', { type: 'integer' }),
      B('quantity', 'Collection offers: how many NFTs (1 up to the collection size)', { type: 'integer' }),
      B('traits', 'Collection offers: only NFTs with these traits, { "Type": ["Value", ...] } (values of one type: any of them; types: all of them)', { type: 'object' }),
    ],
    run: async (ctx) => {
      const u = await owner(ctx);
      if (ctx.body.asset) return prepareOffer(u, { asset: needAddress(ctx.body.asset, 'NFT address'), usd: ctx.body.usd, days: ctx.body.days });
      const c = await collectionOr404(ctx.body.collection);
      return prepareOffer(u, { collectionId: c.id, usd: ctx.body.usd, days: ctx.body.days, quantity: ctx.body.quantity, traits: cleanTraits(ctx.body.traits) });
    },
  },
  {
    method: 'POST',
    path: '/tx/cancel-offer',
    group: 'Trading',
    trade: true,
    returns: '{ id, transaction (base64, sign with your wallet), summary } — then POST /tx/submit',
    summary: 'Cancel your offer: what is still locked comes back.',
    params: [B('offerId', 'Offer id', { required: true })],
    run: async (ctx) => prepareCancelOffer(await owner(ctx), str(ctx.body.offerId)),
  },
  {
    method: 'POST',
    path: '/tx/accept',
    group: 'Trading',
    trade: true,
    returns: '{ id, transaction (base64, sign with your wallet), summary } — then POST /tx/submit',
    summary: 'Accept an offer. For a collection offer, say which of your NFTs to sell.',
    params: [B('offerId', 'Offer id', { required: true }), B('asset', 'Your NFT to sell (collection offers)')],
    run: async (ctx) => prepareAccept(await owner(ctx), str(ctx.body.offerId), ctx.body.asset ? needAddress(ctx.body.asset, 'NFT address') : null),
  },
  {
    method: 'POST',
    path: '/tx/pool-buy',
    group: 'Trading',
    trade: true,
    returns: '{ id, transaction (base64, sign with your wallet), summary } — then POST /tx/submit',
    summary: 'Buy an NFT from a bonding-curve pool at the curve price.',
    params: [B('collection', 'Collection slug', { required: true }), B('asset', 'A specific pool NFT (default: the newest)')],
    run: async (ctx) => {
      const c = await collectionOr404(ctx.body.collection);
      return { ...(await poolBuy(await owner(ctx), c.id, ctx.body.asset ? needAddress(ctx.body.asset, 'NFT address') : null)), kind: 'pool' };
    },
  },
  {
    method: 'POST',
    path: '/tx/pool-sweep',
    group: 'Trading',
    trade: true,
    returns: '{ batch: [{ id, transaction, summary }] } — sign and POST /tx/submit each one',
    summary: 'Buy up to 25 NFTs from a bonding-curve pool at once: the newest, oldest or rarest, optionally only with certain traits. The curve price steps up with each one. Returns a batch.',
    params: [
      B('collection', 'Collection slug', { required: true }),
      B('count', '1 to 25', { type: 'integer', required: true }),
      B('sort', 'new (newest in the pool, default), old or rarity'),
      B('traits', 'Only NFTs with these traits: { "Type": ["Value", ...] }', { type: 'object' }),
    ],
    run: async (ctx) => {
      const c = await collectionOr404(ctx.body.collection);
      return { ...(await poolSweep(await owner(ctx), c.id, { count: ctx.body.count, sort: str(ctx.body.sort ?? 'new', 10), traits: cleanTraits(ctx.body.traits) })), kind: 'pool' };
    },
  },
  {
    method: 'POST',
    path: '/tx/pool-sell',
    group: 'Trading',
    trade: true,
    returns: '{ id, transaction (base64, sign with your wallet), summary } — then POST /tx/submit',
    summary: "Sell one of your NFTs back to the collection's pool.",
    params: [B('collection', 'Collection slug', { required: true }), B('asset', 'Your NFT', { required: true })],
    run: async (ctx) => {
      const c = await collectionOr404(ctx.body.collection);
      return { ...(await poolSell(await owner(ctx), c.id, needAddress(ctx.body.asset, 'NFT address'))), kind: 'pool' };
    },
  },
  {
    method: 'POST',
    path: '/tx/buy-many',
    group: 'Trading',
    trade: true,
    returns: '{ batch: [{ id, transaction, summary }], skipped } — sign and POST /tx/submit each one',
    summary: 'Buy a set of listings you picked (a cart), up to 25 per call, from any collections. Sold or held ones are skipped. Returns a batch.',
    params: [B('listingIds', 'Array of listing ids (up to 25)', { type: 'array', required: true })],
    run: async (ctx) => {
      if (!Array.isArray(ctx.body.listingIds) || !ctx.body.listingIds.length) throw new ApiError('Send listingIds: an array of listing ids');
      return prepareBuySet(await owner(ctx), { listingIds: ctx.body.listingIds.slice(0, 25).map((x) => str(x, 36)) });
    },
  },
  {
    method: 'POST',
    path: '/tx/mint',
    group: 'Trading',
    trade: true,
    returns: '{ batch: [{ id, transaction, summary, asset }], skipped } — sign and POST /tx/submit each one',
    summary: 'Mint from a live collection: up to 25 random NFTs per call (call again for more), or one chosen NFT by index where buyers pick. Uses your cheapest live phase unless you name one.',
    params: [
      B('collection', 'Collection slug', { required: true }),
      B('count', '1 to 25 (default 1)', { type: 'integer' }),
      B('index', 'Buyers-pick collections: the NFT to mint (from GET /collections/:slug/available). Mints one.', { type: 'integer' }),
      B('phase', 'Phase number (default: the cheapest live phase you can mint in)', { type: 'integer' }),
    ],
    run: async (ctx) => {
      const c = await mintingOr404(ctx.body.collection);
      const u = await owner(ctx);
      const phase = await mintPhase(u, c, ctx.body.phase);
      if (ctx.body.index != null) {
        const idx = Number(ctx.body.index);
        if (!Number.isInteger(idx) || idx < 0) throw new ApiError('index must be an NFT index');
        if (c.mint_mode !== 'pick') throw new ApiError('This collection mints a random NFT: leave out index');
        const t = await prepareMint(u, c.id, phase, null, idx);
        return t?.needTopUp ? t : { batch: [{ id: t.id, transaction: t.transaction, summary: t.summary, asset: t.asset }], skipped: [], kind: 'mint' };
      }
      return { ...(await prepareMintBatch(u, c.id, phase, null, countOf(ctx.body.count))), kind: 'mint' };
    },
  },
  {
    method: 'POST',
    path: '/tx/mint-sweep',
    group: 'Trading',
    trade: true,
    returns: '{ batch: [{ id, transaction, summary, asset }], skipped } — sign and POST /tx/submit each one',
    summary: 'Buyers-pick collections: mint up to 25 unminted NFTs at once, at random, rarest first or in order, optionally only with certain traits. Returns a batch.',
    params: [
      B('collection', 'Collection slug', { required: true }),
      B('count', '1 to 25', { type: 'integer', required: true }),
      B('sort', 'random (default), rarity (rarest first) or idx (in order)'),
      B('traits', 'Only NFTs with these traits: { "Type": ["Value", ...] }', { type: 'object' }),
      B('phase', 'Phase number (default: the cheapest live phase you can mint in)', { type: 'integer' }),
    ],
    run: async (ctx) => {
      const c = await mintingOr404(ctx.body.collection);
      if (c.mint_mode !== 'pick') throw new ApiError('Sweeping the mint is for collections where buyers pick. Use POST /tx/mint with count.');
      const u = await owner(ctx);
      const phase = await mintPhase(u, c, ctx.body.phase);
      const sort = ['random', 'rarity', 'idx'].includes(ctx.body.sort) ? ctx.body.sort : 'random';
      return { ...(await prepareMintSweep(u, c.id, phase, null, { count: countOf(ctx.body.count), sort, traits: cleanTraits(ctx.body.traits) })), kind: 'mint' };
    },
  },
  {
    method: 'POST',
    path: '/tx/buy-floor',
    group: 'Trading',
    trade: true,
    returns: '{ plan: { count, listings, pool, mint, totalUsd }, batch: [{ id, transaction, summary }], skipped } — sign and POST /tx/submit each one',
    summary: 'Buy the cheapest NFTs of a collection wherever they are (holder listings, the pool, or a random mint), up to 25 per call. See GET /collections/:slug/floor for a quote first.',
    params: [B('collection', 'Collection slug', { required: true }), B('count', '1 to 25', { type: 'integer', required: true })],
    run: async (ctx) => {
      const c = await collectionOr404(ctx.body.collection);
      const u = await owner(ctx);
      const plan = await floorPlan(u, c, countOf(ctx.body.count));
      if (!plan.count) throw new ApiError('Nothing is for sale or mintable in this collection right now');
      const parts = [
        plan.listings > 0 && (() => prepareSweep(u, { collectionId: c.id, count: plan.listings, sort: 'price' })),
        plan.pool > 0 && (() => poolSweep(u, c.id, { count: plan.pool, sort: 'old' })),
        plan.mint > 0 && (() => prepareMintBatch(u, c.id, plan.phase, null, plan.mint)),
      ].filter(Boolean);
      const batch = [];
      const skipped = [];
      for (const run of parts) {
        try {
          const r = await run();
          if (r?.needTopUp) return batch.length ? { plan, batch, skipped: [...skipped, 'Not enough $CANDYBOOK for the rest'] } : r;
          batch.push(...(r.batch ?? []));
          skipped.push(...(r.skipped ?? []));
        } catch (e) {
          // One source running dry (sold out, a limit, the phase ended) doesn't stop the others.
          if (!(e instanceof MarketError || e instanceof PoolError || e instanceof MintError)) throw e;
          skipped.push(e.message);
        }
      }
      if (!batch.length) throw new ApiError(skipped[0] || 'Nothing could be prepared right now. Try again.');
      return { plan: { count: plan.count, listings: plan.listings, pool: plan.pool, mint: plan.mint, totalUsd: plan.totalUsd }, batch, skipped };
    },
  },
  {
    method: 'POST',
    path: '/tx/submit',
    group: 'Trading',
    trade: true,
    returns: '{ signature, asset }',
    summary: 'Send a transaction you signed. Prepared transactions expire after about a minute: sign and submit right away.',
    params: [B('id', 'The id returned with the transaction', { required: true }), B('signedTransaction', 'The signed transaction, base64', { required: true })],
    run: async (ctx) => {
      const u = await owner(ctx);
      const id = str(ctx.body.id, 36);
      const signed = str(ctx.body.signedTransaction, 20_000);
      if (!id || !signed) throw new ApiError('Send id and signedTransaction');
      const [m] = await query('SELECT 1 FROM market_trades WHERE id = ? AND user_id = ?', [id, u.id]);
      if (m) return submitMarketTrade(u, id, signed);
      const [p] = await query('SELECT 1 FROM pool_trades WHERE id = ? AND user_id = ?', [id, u.id]);
      if (p) return submitPoolTrade(u, id, signed);
      const [mi] = await query("SELECT 1 FROM mints WHERE id = ? AND user_id = ? AND status = 'PENDING'", [id, u.id]);
      if (mi) return submitMint(u, id, signed);
      throw new ApiError('Not found', 404);
    },
  },
];

const KINDS = ['list', 'delist', 'buy', 'offer', 'cancel_offer', 'accept', 'expire', 'auction', 'bid', 'cancel_auction'];
function kindsOf(q) {
  const raw = (q.get('kind') ?? '').split(',').map((k) => k.trim()).filter(Boolean);
  const bad = raw.filter((k) => !KINDS.includes(k));
  if (bad.length) throw new ApiError(`Unknown kind: ${bad.join(', ')}`);
  return raw.length ? raw : null;
}

/** Finds the route for a method + path ("/collections/abc/listings"). Returns { route, params } or null. */
export function match(method, path) {
  const parts = path.split('/').filter(Boolean);
  for (const r of ROUTES) {
    if (r.method !== method) continue;
    const pat = r.path.split('/').filter(Boolean);
    if (pat.length !== parts.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < pat.length; i++) {
      if (pat[i].startsWith(':')) params[pat[i].slice(1)] = decodeURIComponent(parts[i]);
      else if (pat[i] !== parts[i]) {
        ok = false;
        break;
      }
    }
    if (ok) return { route: r, params };
  }
  return null;
}
