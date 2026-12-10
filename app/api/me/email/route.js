import { route } from '../../../../lib/api';
import { emailSettings, removeEmail, setEmailKinds, startEmail, verifyEmail, EmailError } from '../../../../lib/email';

export const dynamic = 'force-dynamic';

/** Your email notification settings: { available, email, pending, kinds: [{ kind, label, on }] }. */
export const GET = route(async ({ user }) => emailSettings(user), { scope: 'email', max: 120 });

/**
 * Body: { action: 'start', email } sends a code · { action: 'verify', code } confirms it ·
 * { action: 'prefs', kinds: [...] } chooses what to email · { action: 'remove' } stops emails and forgets the address.
 */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    if (b.action === 'start') return startEmail(user, b.email);
    if (b.action === 'verify') return verifyEmail(user, b.code);
    if (b.action === 'prefs') return setEmailKinds(user, b.kinds);
    if (b.action === 'remove') return removeEmail(user);
    throw new EmailError('Unknown action');
  },
  { scope: 'email-set', max: 20 }
);
