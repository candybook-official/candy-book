import { route } from '../../../../lib/api';
import { audit, requireAdmin } from '../../../../lib/admin';
import { adminReports, handleReport } from '../../../../lib/alerts';

export const dynamic = 'force-dynamic';

/** GET ?status=OPEN|DONE|DISMISSED&page=N: reported collections. */
export const GET = route(
  async ({ request, user }) => {
    requireAdmin(user);
    const sp = new URL(request.url).searchParams;
    return adminReports({ status: sp.get('status') || 'OPEN', page: sp.get('page') });
  },
  { scope: 'admin', max: 120 }
);

/** Body: { id, status: DONE | DISMISSED | OPEN, view }: marks a report handled (and returns that list again). */
export const POST = route(
  async ({ request, user }) => {
    requireAdmin(user);
    const b = (await request.json().catch(() => null)) ?? {};
    await handleReport(b.id, b.status);
    await audit(user, `report.${String(b.status ?? '').toLowerCase()}`, String(b.id ?? ''));
    return adminReports({ status: b.view || 'OPEN' });
  },
  { scope: 'admin', max: 60 }
);
