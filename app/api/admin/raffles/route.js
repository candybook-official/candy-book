import { route } from '../../../../lib/api';
import { audit, requireAdmin } from '../../../../lib/admin';
import { adminRaffles, setRaffleHidden } from '../../../../lib/raffles';

export const dynamic = 'force-dynamic';

/** GET ?page=N: every raffle (newest first) and the raffle wallet. */
export const GET = route(
  async ({ request, user }) => {
    requireAdmin(user);
    return adminRaffles({ page: new URL(request.url).searchParams.get('page') });
  },
  { scope: 'admin', max: 120 }
);

/** Body: { id, hidden } hides a raffle from the lists (it still draws and pays out). */
export const POST = route(
  async ({ request, user }) => {
    requireAdmin(user);
    const b = (await request.json().catch(() => null)) ?? {};
    await setRaffleHidden(String(b.id ?? ''), Boolean(b.hidden));
    await audit(user, b.hidden ? 'raffle.hide' : 'raffle.show', String(b.id ?? ''));
    return adminRaffles({});
  },
  { scope: 'admin', max: 60 }
);
