import { route } from '../../../../lib/api';
import { audit, requireAdmin } from '../../../../lib/admin';
import { DiscordError, discordAdmin, grantDays, registerCommands } from '../../../../lib/discord';

export const dynamic = 'force-dynamic';

/** GET: bot status (env, invite link, interactions URL) and every server it's in. */
export const GET = route(
  async ({ user }) => {
    requireAdmin(user);
    return discordAdmin();
  },
  { scope: 'admin', max: 120 }
);

/** Body: { action: 'register' } registers the slash commands · { action: 'grant', guildId, days } adds free days. */
export const POST = route(
  async ({ request, user }) => {
    requireAdmin(user);
    const b = (await request.json().catch(() => null)) ?? {};
    if (b.action === 'register') {
      const r = await registerCommands();
      await audit(user, 'discord.register', null, r);
      return { ...(await discordAdmin()), message: `Registered: /${r.registered.join(', /')}` };
    }
    if (b.action === 'grant') {
      await grantDays(b.guildId, b.days);
      await audit(user, 'discord.grant', String(b.guildId), { days: b.days });
      return { ...(await discordAdmin()), message: 'Days added' };
    }
    throw new DiscordError('Bad request');
  },
  { scope: 'admin', max: 30 }
);
