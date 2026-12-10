import { route } from '../../../lib/api';
import { addAlert, changeAlert, listAlerts } from '../../../lib/alerts';

export const dynamic = 'force-dynamic';

/** GET ?c=<collection id>: your alerts for one collection (or all of them without ?c). */
export const GET = route(async ({ request, user }) => listAlerts(user, new URL(request.url).searchParams.get('c')), { scope: 'alerts', max: 120 });

/**
 * Body: { action: 'add', collectionId, kind: 'floor' | 'rank', usd?, maxRank? } · { action: 'remove', id } ·
 * { action: 'switch', id, on }.
 */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    if (b.action === 'add') return addAlert(user, b);
    if (b.action === 'remove') return changeAlert(user, b.id, undefined);
    return changeAlert(user, b.id, Boolean(b.on));
  },
  { scope: 'alerts-set', max: 60 }
);
