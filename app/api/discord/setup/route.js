import { route } from '../../../../lib/api';
import { DiscordError, addRule, deleteRule, guildSetup, preparePayment } from '../../../../lib/discord';

export const dynamic = 'force-dynamic';

/** GET ?t=<setup link>: the server, its rules, roles the bot can give and billing. */
export const GET = route(async ({ request, user }) => guildSetup(new URL(request.url).searchParams.get('t'), user), { scope: 'discord', max: 60 });

/**
 * Body: { t, action, ... }
 *   add { kind: 'nft' | 'token', address, min, roleId } · delete { id } · pay { months } (returns a transaction to sign)
 */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    const t = typeof b.t === 'string' ? b.t.slice(0, 600) : '';
    switch (b.action) {
      case 'add':
        return addRule(t, user, { kind: b.kind, address: b.address, min: b.min, roleId: b.roleId });
      case 'delete':
        return deleteRule(t, user, b.id);
      case 'pay':
        return preparePayment(t, user, b.months);
      default:
        throw new DiscordError('Bad request');
    }
  },
  { scope: 'discord', max: 30 }
);
