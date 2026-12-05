import { route } from '../../../../../lib/api';
import { CollectionError } from '../../../../../lib/collections';
import { listAirdrops, prepareAirdrop } from '../../../../../lib/airdrops';
import { pageInfo, pageParams } from '../../../../../lib/paging.mjs';

export const dynamic = 'force-dynamic';

/** Past airdrops for this collection, one page (?page=&limit=) at a time. */
export const GET = route(
  async ({ request, user, params }) => {
    const { page, limit } = pageParams(request.url, { size: 10 });
    const { airdrops, total } = await listAirdrops(user, params.id, page, limit);
    return { airdrops, ...pageInfo(total, page, limit) };
  },
  { scope: 'airdrop-list', max: 60 }
);

/** Body: { recipients: "wallet[,count] per line" }. Builds the creator's SOL payment for the airdrop. */
export const POST = route(
  async ({ request, user, params }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    if (typeof b.recipients !== 'string' || b.recipients.length > 200_000) throw new CollectionError('Bad request');
    return prepareAirdrop(user, params.id, b.recipients);
  },
  { scope: 'airdrop', max: 10 }
);
