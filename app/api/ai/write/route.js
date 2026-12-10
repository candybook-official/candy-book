import { route } from '../../../../lib/api';
import { account } from '../../../../lib/ai/credits';
import { write, writerInfo } from '../../../../lib/ai/writer';

export const dynamic = 'force-dynamic';

/** GET: what one use of the AI writer can cost, and your AI credits. */
export const GET = route(async ({ user }) => writerInfo(user), { scope: 'ai', max: 600 });

/** Body: { kind, ... } (see lib/ai/writer.js). Returns { result, balance }. */
export const POST = route(
  async ({ request, user }) => {
    const result = await write(user, (await request.json().catch(() => null)) ?? {});
    return { result, balance: (await account(user.id)).balance };
  },
  { scope: 'ai-write', max: 30 }
);
