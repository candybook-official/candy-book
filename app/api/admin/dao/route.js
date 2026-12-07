import { route } from '../../../../lib/api';
import { audit, requireAdmin } from '../../../../lib/admin';
import { query } from '../../../../lib/db';
import { adminAction, adminProposals, daoSettings, hideComment, saveDaoSettings } from '../../../../lib/dao';

export const dynamic = 'force-dynamic';

/** GET: DAO settings, launched collections to pick from, and every proposal (review queue first). */
export const GET = route(
  async ({ user }) => {
    requireAdmin(user);
    const collections = await query(
      "SELECT id, name, slug FROM collections WHERE external = 0 AND collection_address IS NOT NULL AND status IN ('LIVE', 'ENDING', 'CLOSED') ORDER BY live_at DESC LIMIT 200"
    );
    return { settings: await daoSettings(true), collections, proposals: await adminProposals() };
  },
  { scope: 'admin', max: 120 }
);

/**
 * Body: { action: 'settings', values } saves DAO settings.
 *       { action: 'open' | 'reject' | 'cancel' | 'executed', id, note?, tx? } reviews or follows up a proposal.
 *       { action: 'hide_comment', id, hidden }.
 */
export const POST = route(
  async ({ request, user }) => {
    requireAdmin(user);
    const b = (await request.json().catch(() => null)) ?? {};
    if (b.action === 'settings') {
      const s = await saveDaoSettings(b.values ?? {});
      await audit(user, 'dao_settings', null, { keys: Object.keys(b.values ?? {}) });
      return { settings: s };
    }
    if (b.action === 'hide_comment') {
      await hideComment(b.id, Boolean(b.hidden));
      await audit(user, 'dao_comment', String(b.id), { hidden: Boolean(b.hidden) });
      return { ok: true };
    }
    const r = await adminAction(b.id, b.action, { note: b.note, tx: b.tx });
    await audit(user, `dao_${b.action}`, String(b.id), { note: b.note || undefined, tx: b.tx || undefined });
    return r;
  },
  { scope: 'admin', max: 60 }
);
