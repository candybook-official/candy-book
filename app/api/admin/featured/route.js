import { route } from '../../../../lib/api';
import { audit, requireAdmin } from '../../../../lib/admin';
import { adminFeatured, deleteFeatured, moveFeatured, saveFeatured, setFeaturedActive, FeaturedError } from '../../../../lib/featured';

export const dynamic = 'force-dynamic';

/** GET: every featured banner, in carousel order. */
export const GET = route(
  async ({ user }) => {
    requireAdmin(user);
    return { banners: await adminFeatured() };
  },
  { scope: 'admin', max: 120 }
);

/**
 * Body: { action: 'save', id?, values } adds (no id) or edits a banner.
 *       { action: 'toggle', id, active } shows or hides it.
 *       { action: 'move', id, dir: -1 | 1 } moves it up or down.
 *       { action: 'delete', id }.
 * Each returns { banners }.
 */
export const POST = route(
  async ({ request, user }) => {
    requireAdmin(user);
    const b = (await request.json().catch(() => null)) ?? {};
    let banners;
    if (b.action === 'save') banners = await saveFeatured(b.values ?? {}, b.id || null);
    else if (b.action === 'toggle') banners = await setFeaturedActive(b.id, Boolean(b.active));
    else if (b.action === 'move') banners = await moveFeatured(b.id, Number(b.dir));
    else if (b.action === 'delete') banners = await deleteFeatured(b.id);
    else throw new FeaturedError('Unknown action');
    await audit(user, `featured_${b.action}`, b.id ? String(b.id) : null, b.action === 'save' ? { title: String(b.values?.title ?? '').slice(0, 80) } : b.action === 'toggle' ? { active: Boolean(b.active) } : undefined);
    return { banners };
  },
  { scope: 'admin', max: 60 }
);
