import { route } from '../../../lib/api';
import { ApiError, createKey, developerOverview, revokeKey } from '../../../lib/api-keys';

export const dynamic = 'force-dynamic';

/** The Developers page: plans, your plan, your API keys and recent usage. */
export const GET = route(async ({ user }) => developerOverview(user), { scope: 'developer', max: 60 });

/** Body: { action: 'create_key', name } (the key is returned once) or { action: 'revoke_key', id }. */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    if (b.action === 'create_key') return createKey(user, b.name);
    if (b.action === 'revoke_key') return revokeKey(user, b.id);
    throw new ApiError('Bad request');
  },
  { scope: 'developer-keys', max: 20 }
);
