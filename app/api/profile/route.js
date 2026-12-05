import { route } from '../../../lib/api';
import { checkProfileVerify, myProfile, ProfileError, startProfileVerify, unlinkProfile } from '../../../lib/profiles';

export const dynamic = 'force-dynamic';

/** Your profile verification state. */
export const GET = route(async ({ user }) => myProfile(user), { scope: 'profile', max: 60 });

/** Body: { action: 'start', handle } for a code · { action: 'check', url } with the post's link · { action: 'unlink' }. */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    if (b.action === 'start') return startProfileVerify(user, typeof b.handle === 'string' ? b.handle.slice(0, 80) : '');
    if (b.action === 'check') return checkProfileVerify(user, typeof b.url === 'string' ? b.url.slice(0, 300) : '');
    if (b.action === 'unlink') return unlinkProfile(user);
    throw new ProfileError('Bad request');
  },
  { scope: 'profile-verify', max: 10 }
);
