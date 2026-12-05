import { route } from '../../../lib/api';
import { listExplore } from '../../../lib/collections';
import { pageInfo, pageParams } from '../../../lib/paging.mjs';

export const dynamic = 'force-dynamic';

/** GET ?page=&limit= : featured live drops, then one page of all other launched collections. */
export const GET = route(
  async ({ request }) => {
    const { page, limit } = pageParams(request.url, { size: 24 });
    const { featured, collections, total } = await listExplore(page, limit);
    return { featured, collections, ...pageInfo(total, page, limit) };
  },
  { auth: false }
);
