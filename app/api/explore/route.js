import { route } from '../../../lib/api';
import { listExplore } from '../../../lib/collections';
import { pageInfo, pageParams } from '../../../lib/paging.mjs';

export const dynamic = 'force-dynamic';

/**
 * GET ?page=&limit= : featured live drops, then one page of all other launched collections.
 * &flat=1 : one list of exactly `limit` per page, featured drops first.
 */
export const GET = route(
  async ({ request }) => {
    const { page, limit } = pageParams(request.url, { size: 24 });
    const flat = new URL(request.url).searchParams.get('flat') === '1';
    const { featured, collections, total } = await listExplore(page, limit, { flat });
    return { featured, collections, ...pageInfo(total, page, limit) };
  },
  { auth: false }
);
