import { route } from '../../../lib/api';
import { createCollection, listMine } from '../../../lib/collections';
import { pageInfo, pageParams } from '../../../lib/paging.mjs';

export const dynamic = 'force-dynamic';

/** The signed-in creator's collections: all still being set up, plus one page (?page=&limit=) of launched ones. */
export const GET = route(
  async ({ request, user }) => {
    const { page, limit } = pageParams(request.url, { size: 12 });
    const { setup, launched, projects, total } = await listMine(user, page, limit);
    return { setup, launched, projects, ...pageInfo(total, page, limit) };
  },
  { scope: 'collections-list', max: 60 }
);

/** Create a collection (details only; the zip is uploaded next). */
export const POST = route(
  async ({ request, user }) => ({ collection: await createCollection(user, (await request.json().catch(() => null)) ?? {}) }),
  { scope: 'collections-create', max: 10 }
);
