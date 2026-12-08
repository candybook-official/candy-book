import { route } from '../../../lib/api';
import { getRequestUser } from '../../../lib/users';
import { listRaffles } from '../../../lib/raffles';

export const dynamic = 'force-dynamic';

/** GET ?tab=live|ended|mine|tickets&kind=nft|sol|token&sort=ending|new|price|popular&page=N — 20 a page. */
export const GET = route(
  async ({ request }) => {
    const u = new URL(request.url).searchParams;
    const tab = String(u.get('tab') ?? 'live');
    const user = tab === 'mine' || tab === 'tickets' ? await getRequestUser(request).catch(() => null) : null;
    return listRaffles({ tab, kind: String(u.get('kind') ?? ''), sort: String(u.get('sort') ?? 'ending'), page: u.get('page'), user });
  },
  { auth: false }
);
