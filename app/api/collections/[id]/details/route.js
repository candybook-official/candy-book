import { route } from '../../../../../lib/api';
import { updateDetails } from '../../../../../lib/collections';

export const dynamic = 'force-dynamic';

/** Body: { description, website, x, links: [{ label, url }] }. Editable any time by the creator. */
export const PATCH = route(
  async ({ request, user, params }) => ({ collection: await updateDetails(user, params.id, (await request.json().catch(() => null)) ?? {}) }),
  { scope: 'collections-details', max: 20 }
);
