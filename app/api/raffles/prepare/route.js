import { route } from '../../../../lib/api';
import { RaffleError, prepareBuy, prepareCreate, prepareProceeds, prepareRefund, prepareReclaim } from '../../../../lib/raffles';

export const dynamic = 'force-dynamic';

const id = (v) => (typeof v === 'string' ? v.slice(0, 36) : '');

/**
 * Body: { action, ... } for the signed-in wallet to sign:
 *   create { prize: { kind: 'nft', asset } | { kind: 'sol', amount } | { kind: 'token', mint, amount }, title, description,
 *            ticketUsd, maxTickets, maxPerWallet?, minTickets?, winners?, durationHours, gate? }
 *   buy { raffleId, count } · proceeds { raffleId } · refund { raffleId } · reclaim { raffleId } (also cancels)
 *   Winners don't claim: their prizes are sent automatically after the draw.
 */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    switch (b.action) {
      case 'create':
        return prepareCreate(user, b);
      case 'buy':
        return prepareBuy(user, id(b.raffleId), b.count);
      case 'claim':
        throw new RaffleError('Prizes are sent to winners automatically after the draw');
      case 'proceeds':
        return prepareProceeds(user, id(b.raffleId));
      case 'refund':
        return prepareRefund(user, id(b.raffleId));
      case 'reclaim':
        return prepareReclaim(user, id(b.raffleId));
      default:
        throw new RaffleError('Bad request');
    }
  },
  { scope: 'raffle', max: 30 }
);
