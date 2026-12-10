import { route } from '../../../../lib/api';
import { audit, requireAdmin } from '../../../../lib/admin';
import { AiError } from '../../../../lib/ai/errors';
import { aiAdmin, saveAiSettings } from '../../../../lib/ai/admin';
import { setAllEnabled, setModelEnabled, setModelSort, startSync } from '../../../../lib/ai/catalog';

export const dynamic = 'force-dynamic';

const filters = (sp) => ({
  q: (sp.get('q') || '').slice(0, 80),
  category: (sp.get('category') || '').slice(0, 40),
  state: sp.get('state') || '',
  unit: (sp.get('unit') || '').slice(0, 40),
  feature: sp.get('feature') || '',
  sort: sp.get('sort') || '',
});

/**
 * GET ?q=&category=&state=on|off|priced|priced-off|unpriced&unit=&feature=images|text|transparent|styles
 *     &sort=on|name|cheap|dear|unit|type|maker: models, settings, totals, the AI vault.
 */
export const GET = route(
  async ({ request, user }) => {
    requireAdmin(user);
    return aiAdmin(filters(new URL(request.url).searchParams));
  },
  { scope: 'admin', max: 120 }
);

/**
 * Body: { action, ... }
 *   sync                          start pulling models and prices from the provider (runs in the background)
 *   toggle { id, enabled }        one model on / off
 *   all { enabled }               every model the current filters show: on (only priced ones) or off
 *   sort { id, sort }             higher shows first
 *   settings { multiplier?, minTopupUsd?, cutoutModel?, upscaleModel?, trainerModel?, writerModel?, writerMaxUsd? }
 */
export const POST = route(
  async ({ request, user }) => {
    requireAdmin(user);
    const b = (await request.json().catch(() => null)) ?? {};
    const sp = new URL(request.url).searchParams;
    let note = null;
    if (b.action === 'sync') {
      startSync();
      await audit(user, 'ai.sync', null, null);
    } else if (b.action === 'toggle') {
      const r = await setModelEnabled(String(b.id ?? ''), Boolean(b.enabled));
      if (!r.ok) throw new AiError(r.reason);
      await audit(user, b.enabled ? 'ai.model.on' : 'ai.model.off', String(b.id ?? ''));
    } else if (b.action === 'all') {
      const f = filters(sp);
      const r = await setAllEnabled(Boolean(b.enabled), f);
      note = `${r.changed} models ${b.enabled ? 'switched on' : 'switched off'}`;
      await audit(user, b.enabled ? 'ai.model.all-on' : 'ai.model.all-off', null, f);
    } else if (b.action === 'sort') {
      await setModelSort(String(b.id ?? ''), b.sort);
    } else if (b.action === 'settings') {
      const clean = await saveAiSettings(b);
      await audit(user, 'ai.settings', null, clean);
      note = 'Saved';
    } else throw new AiError('Bad request');
    return { ...(await aiAdmin(filters(sp))), note };
  },
  { scope: 'admin', max: 60 }
);
