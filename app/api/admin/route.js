import { route } from '../../../lib/api';
import { AdminError, actions, apiAdmin, apiBanAction, collections, launches, logs, overview, requireAdmin, retryLaunch, saveSettings, setFlag, settings, wallets } from '../../../lib/admin';
import { pageParams } from '../../../lib/paging.mjs';

export const dynamic = 'force-dynamic';

/** GET ?view=overview|wallets|collections|launches|logs|actions|settings|api (admins only). */
export const GET = route(
  async ({ request, user }) => {
    requireAdmin(user);
    const sp = new URL(request.url).searchParams;
    const { page, limit } = pageParams(request.url, { size: 20 });
    switch (sp.get('view')) {
      case 'overview':
        return overview();
      case 'wallets':
        return { wallets: await wallets() };
      case 'collections':
        return collections({ q: sp.get('q') ?? '', status: sp.get('status') ?? '', flag: sp.get('flag') ?? '', page, limit });
      case 'launches':
        return { launches: await launches() };
      case 'logs':
        return logs({ kind: sp.get('kind') ?? '', failed: sp.get('failed') === '1', q: sp.get('q') ?? '', page, limit });
      case 'actions':
        return actions({ page, limit });
      case 'settings':
        return settings();
      case 'api':
        return apiAdmin();
      default:
        throw new AdminError('Bad request');
    }
  },
  { scope: 'admin', max: 120 }
);

/** Body: { action: 'flag', id, flag, on, reason } | { action: 'retry', id } | { action: 'settings', values }. */
export const POST = route(
  async ({ request, user }) => {
    requireAdmin(user);
    const b = (await request.json().catch(() => null)) ?? {};
    if (b.action === 'flag') return setFlag(user, b.id, b.flag, Boolean(b.on), b.reason);
    if (b.action === 'retry') return retryLaunch(user, b.id);
    if (b.action === 'settings') return saveSettings(user, b.values);
    if (b.action === 'api_ban') return apiBanAction(user, { kind: b.kind, target: b.target, ban: Boolean(b.ban), reason: b.reason });
    throw new AdminError('Bad request');
  },
  { scope: 'admin-write', max: 60 }
);
