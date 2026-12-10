import { route } from '../../../../lib/api';
import { prepareAuction, prepareBid, prepareCancelAuction } from '../../../../lib/auctions';
import { MarketError, cleanTraits, prepareAccept, prepareBulkList, prepareBuy, prepareCancelOffer, prepareDelist, prepareList, prepareOffer, prepareSweep, prepareBuySet } from '../../../../lib/market';

export const dynamic = 'force-dynamic';

const id = (v) => (typeof v === 'string' ? v.slice(0, 64) : '');

/**
 * Body: { action, ... } for the signed-in wallet to sign:
 *   list { asset, usd } · delist { listingId } · buy { listingId }
 *   offer { asset | collectionId, usd, days (1|7|30), quantity, traits? { type: [values] } } · cancel_offer { offerId } · accept { offerId, asset? }
 *   auction { asset, usd (starting price), hours (1|6|12|24|72|168) } · bid { auctionId, usd } · cancel_auction { auctionId }
 *   sweep { collectionId, count, maxUsd?, sort? (price|rarity|new), traits? { type: [values] } } · buy_set { listingIds } (the cart)
 *   bulk_list { items: [{ asset, usd }] }  (these three return { batch: [...] }, up to 10 at a time)
 */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    switch (b.action) {
      case 'list':
        return prepareList(user, { asset: id(b.asset), usd: b.usd });
      case 'delist':
        return prepareDelist(user, id(b.listingId));
      case 'buy':
        return prepareBuy(user, id(b.listingId));
      case 'offer':
        return prepareOffer(user, { asset: b.asset ? id(b.asset) : null, collectionId: id(b.collectionId), usd: b.usd, days: b.days, quantity: b.quantity, traits: cleanTraits(b.traits) });
      case 'auction':
        return prepareAuction(user, { asset: id(b.asset), usd: b.usd, hours: b.hours });
      case 'bid':
        return prepareBid(user, { auctionId: id(b.auctionId), usd: b.usd });
      case 'cancel_auction':
        return prepareCancelAuction(user, id(b.auctionId));
      case 'sweep':
        return prepareSweep(user, { collectionId: id(b.collectionId), count: b.count, maxUsd: b.maxUsd, sort: String(b.sort ?? 'price'), traits: cleanTraits(b.traits) });
      case 'buy_set':
        return prepareBuySet(user, { listingIds: b.listingIds });
      case 'bulk_list':
        return prepareBulkList(user, { items: b.items });
      case 'cancel_offer':
        return prepareCancelOffer(user, id(b.offerId));
      case 'accept':
        return prepareAccept(user, id(b.offerId), b.asset ? id(b.asset) : null);
      default:
        throw new MarketError('Bad request');
    }
  },
  { scope: 'market', max: 60 }
);
