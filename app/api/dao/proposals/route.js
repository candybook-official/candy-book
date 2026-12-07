import { route } from '../../../../lib/api';
import { getRequestUser } from '../../../../lib/users';
import { createProposal, listProposals } from '../../../../lib/dao';

export const dynamic = 'force-dynamic';

/** GET ?page=: { active, ended, mine (yours in review), total, page, pages }. */
export const GET = route(
  async ({ request }) => {
    const user = await getRequestUser(request).catch(() => null);
    const page = Math.max(1, Math.round(Number(new URL(request.url).searchParams.get('page')) || 1));
    return listProposals({ wallet: user?.wallet_address ?? null, page });
  },
  { auth: false }
);

/** POST { title, body, kind: basic|choice, options?, durationHours, ask?: { amount, token: SOL|TOKEN, to } }: a holder proposes. */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    return createProposal(user, b);
  },
  { scope: 'dao-propose', max: 10 }
);
