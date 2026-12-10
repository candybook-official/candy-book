import { route } from '../../../lib/api';
import { hasReminder, setReminder } from '../../../lib/alerts';

export const dynamic = 'force-dynamic';

/** GET ?c=<collection id>: { reminder } — is a "tell me when the mint goes live" set? */
export const GET = route(async ({ request, user }) => hasReminder(user, new URL(request.url).searchParams.get('c')), { scope: 'reminders', max: 120 });

/** Body: { collectionId, on }. */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    return setReminder(user, b.collectionId, Boolean(b.on));
  },
  { scope: 'reminders-set', max: 60 }
);
