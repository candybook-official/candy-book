import { cookies } from 'next/headers';
import { route } from '../../../../lib/api';
import { AdminError, audit, requireAdmin } from '../../../../lib/admin';
import { PREVIEW_COOKIE, isPreviewing, previewToken, setSiteMode, siteMode } from '../../../../lib/site-mode';

export const dynamic = 'force-dynamic';

const cookie = (secure) => ({ httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: 30 * 86400 });

async function view() {
  const mode = await siteMode();
  const jar = await cookies();
  return { soon: mode.soon, forced: mode.forced, previewing: isPreviewing(mode.token, jar.get(PREVIEW_COOKIE)?.value) };
}

/** GET: { soon, forced, previewing } (admins only). */
export const GET = route(
  async ({ user }) => {
    requireAdmin(user);
    return view();
  },
  { scope: 'admin', max: 120 }
);

/**
 * Body: { action: 'mode', soon } switches between the full site and the coming-soon page.
 *       { action: 'preview', on } lets this browser see the full site while it's in coming-soon mode.
 *       { action: 'end_previews' } ends every browser's preview (a new token), this one included.
 */
export const POST = route(
  async ({ request, user }) => {
    requireAdmin(user);
    const b = (await request.json().catch(() => null)) ?? {};
    const jar = await cookies();
    let previewing = isPreviewing((await siteMode()).token, jar.get(PREVIEW_COOKIE)?.value);
    const secure = (process.env.NEXT_PUBLIC_SITE_URL || '').startsWith('https://');
    if (b.action === 'mode') {
      await setSiteMode(Boolean(b.soon));
      await audit(user, 'site_mode', null, { mode: b.soon ? 'coming soon' : 'live' });
      // The admin switching it on keeps seeing the full site, so they can carry on checking it.
      if (b.soon) {
        jar.set(PREVIEW_COOKIE, await previewToken(), cookie(secure));
        previewing = true;
      }
    } else if (b.action === 'preview') {
      if (b.on) jar.set(PREVIEW_COOKIE, await previewToken(), cookie(secure));
      else jar.delete(PREVIEW_COOKIE);
      previewing = Boolean(b.on);
    } else if (b.action === 'end_previews') {
      await previewToken(true);
      jar.delete(PREVIEW_COOKIE);
      previewing = false;
      await audit(user, 'end_previews', null, null);
    } else {
      throw new AdminError('Bad request');
    }
    const mode = await siteMode();
    return { soon: mode.soon, forced: mode.forced, previewing };
  },
  { scope: 'admin', max: 60 }
);
