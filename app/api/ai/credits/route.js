import { route } from '../../../../lib/api';
import { account, ledger } from '../../../../lib/ai/credits';
import { getSettings } from '../../../../lib/settings';

export const dynamic = 'force-dynamic';

/** GET ?page=N: your AI credits and their history. */
export const GET = route(
  async ({ request, user }) => ({
    account: await account(user.id),
    ledger: await ledger(user.id, new URL(request.url).searchParams.get('page')),
    minTopupUsd: (await getSettings()).aiMinTopupUsd,
  }),
  { scope: 'ai', max: 120 }
);
