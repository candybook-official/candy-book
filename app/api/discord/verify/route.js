import { route } from '../../../../lib/api';
import { DiscordError, linkAndSync, unlink, verifyInfo } from '../../../../lib/discord';

export const dynamic = 'force-dynamic';

/** GET ?t=<verify link>: the server's name and holder roles. */
export const GET = route(async ({ request }) => verifyInfo(new URL(request.url).searchParams.get('t')), { auth: false, scope: 'discord-verify', max: 30 });

/** Body: { t } links the signed-in wallet to the Discord account and gives roles · { action: 'unlink' } removes every link. */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    if (b.action === 'unlink') return unlink(user);
    if (typeof b.t !== 'string') throw new DiscordError('Bad request');
    return linkAndSync(b.t.slice(0, 600), user);
  },
  { scope: 'discord-verify', max: 10 }
);
