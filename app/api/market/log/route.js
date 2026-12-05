import { route } from '../../../../lib/api';
import { marketLog } from '../../../../lib/market';
import { pageInfo, pageParams } from '../../../../lib/paging.mjs';

export const dynamic = 'force-dynamic';

/** GET ?page=&limit= : every confirmed marketplace transaction, newest first. */
export const GET = route(
  async ({ request }) => {
    const { page, limit } = pageParams(request.url, { size: 20 });
    const data = await marketLog({ page, limit });
    return { ...data, ...pageInfo(data.total, page, limit) };
  },
  { auth: false }
);
