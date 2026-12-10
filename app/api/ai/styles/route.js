import { route } from '../../../../lib/api';
import { deleteStyle, listStyles, trainStyle } from '../../../../lib/ai/styles';
import { enabledTrainers } from '../../../../lib/ai/catalog';

export const dynamic = 'force-dynamic';

export const GET = route(async ({ user }) => ({ styles: await listStyles(user), training: (await enabledTrainers()).length > 0 }), { scope: 'ai', max: 600 });

/** Body: { name, trigger, files[], steps?, quote? } trains a style (quote: only the price). */
export const POST = route(async ({ request, user }) => trainStyle(user, await request.json().catch(() => ({}))), { scope: 'ai-train', max: 20 });

/** ?id= deletes a style. */
export const DELETE = route(async ({ request, user }) => deleteStyle(user, new URL(request.url).searchParams.get('id')), { scope: 'ai-delete', max: 30 });
