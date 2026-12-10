import { route } from '../../../../lib/api';
import { publicProfile } from '../../../../lib/profiles';
import { pageParams } from '../../../../lib/paging.mjs';

export const dynamic = 'force-dynamic';

/** GET ?page=&limit= : a wallet's public profile and the collections it launched. */
export const GET = route(
  async ({ request, params }) => {
    const { page, limit } = pageParams(request.url, { size: 12 });
    return publicProfile(params.wallet, { page, limit });
  },
  { auth: false, scope: 'profile', max: 180 }
);
