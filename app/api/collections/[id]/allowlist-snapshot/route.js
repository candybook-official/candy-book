import { route } from '../../../../../lib/api';
import { allowlistFromSnapshot } from '../../../../../lib/creator';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Body: { phase, source: 'collection' | 'dao', from?, minHeld?, walletLimit?, mode: 'add' | 'replace' }: fills an
 * allowlist phase from another collection's holders or the DAO's latest vote snapshot.
 */
export const POST = route(
  async ({ request, user, params }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    return allowlistFromSnapshot(user, params.id, b);
  },
  { scope: 'allowlist-snapshot', max: 6 }
);
