import { route } from '../../../../../lib/api';
import { creatorAnalytics } from '../../../../../lib/creator';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/** GET: the creator's analytics for their collection (holders, secondary sales, royalties, mint speed). */
export const GET = route(async ({ user, params }) => creatorAnalytics(user, params.id), { scope: 'creator-analytics', max: 20 });
