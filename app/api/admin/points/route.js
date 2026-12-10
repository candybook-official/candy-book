import { route } from '../../../../lib/api';
import { audit, requireAdmin } from '../../../../lib/admin';
import { deleteSeason, markPaid, saveSeason, seasonResults, seasons } from '../../../../lib/stats';

export const dynamic = 'force-dynamic';

/** GET: every season · GET ?season=<id>: that season's top 100 and who was paid. */
export const GET = route(
  async ({ request, user }) => {
    requireAdmin(user);
    const id = new URL(request.url).searchParams.get('season');
    return id ? seasonResults(id) : { seasons: await seasons() };
  },
  { scope: 'admin', max: 120 }
);

/** Body: { action: 'save', id?, name, startsAt, endsAt, rewards } · { action: 'delete', id } · { action: 'paid', id, wallet, place, points, amount, signature }. */
export const POST = route(
  async ({ request, user }) => {
    requireAdmin(user);
    const b = (await request.json().catch(() => null)) ?? {};
    if (b.action === 'delete') {
      await audit(user, 'points.season.delete', String(b.id));
      return { seasons: await deleteSeason(b.id) };
    }
    if (b.action === 'paid') {
      await audit(user, 'points.paid', `${b.id}:${b.wallet}`, { amount: b.amount, signature: b.signature });
      return markPaid(b.id, b);
    }
    const list = await saveSeason(b);
    await audit(user, 'points.season.save', b.id ? String(b.id) : b.name);
    return { seasons: list };
  },
  { scope: 'admin', max: 60 }
);
