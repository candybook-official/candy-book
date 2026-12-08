import { route } from '../../../../lib/api';
import { audit, requireAdmin } from '../../../../lib/admin';
import { AiError } from '../../../../lib/ai/errors';
import { aiAdmin, saveAiSettings } from '../../../../lib/ai/admin';
import { setAllEnabled, setModelEnabled, setModelSort, syncCatalog } from '../../../../lib/ai/catalog';

export const dynamic = 'force-dynamic';
export const maxDuration = 600;

const filters = (sp) => ({ q: (sp.get('q') || '').slice(0, 80), category: (sp.get('category') || '').slice(0, 40), state: sp.get('state') || '' });

/** GET ?q=&category=&state=on|off|unpriced: models, settings, totals, the AI vault. */
export const GET = route(
  async ({ request, user }) => {
    requireAdmin(user);
    return aiAdmin(filters(new URL(request.url).searchParams));
  },
  { scope: 'admin', max: 120 }
);

/**
 * Body: { action, ... }
 *   sync                          pull models and prices from the provider
 *   toggle { id, enabled }        one model on / off
 *   all { enabled, category? }    every priceable model on, or everything off
 *   sort { id, sort }             higher shows first
 *   settings { multiplier?, minTopupUsd?, cutoutModel?, trainerModel? }
 */
export const POST = route(
  async ({ request, user }) => {
    requireAdmin(user);
    const b = (await request.json().catch(() => null)) ?? {};
    const sp = new URL(request.url).searchParams;
    let note = null;
    if (b.action === 'sync') {
      let r;
      try {
        r = await syncCatalog();
      } catch (e) {
        throw new AiError(e.message);
      }
      note = `Synced ${r.synced} models, ${r.priced} can be priced.${r.errors.length ? ` Problems: ${r.errors.join('; ')}` : ''}`;
      await audit(user, 'ai.sync', null, r);
    } else if (b.action === 'toggle') {
      const r = await setModelEnabled(String(b.id ?? ''), Boolean(b.enabled));
      if (!r.ok) throw new AiError(r.reason);
      await audit(user, b.enabled ? 'ai.model.on' : 'ai.model.off', String(b.id ?? ''));
    } else if (b.action === 'all') {
      const r = await setAllEnabled(Boolean(b.enabled), String(b.category ?? ''));
      note = `${r.changed} models ${b.enabled ? 'switched on' : 'switched off'}`;
      await audit(user, b.enabled ? 'ai.model.all-on' : 'ai.model.all-off', String(b.category ?? ''));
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
