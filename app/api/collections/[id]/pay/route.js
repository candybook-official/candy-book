import { route } from '../../../../../lib/api';
import { prepareLaunchPayment } from '../../../../../lib/collections';

export const dynamic = 'force-dynamic';

/** Builds the launch payment for the creator's wallet to sign. */
export const POST = route(async ({ user, params }) => prepareLaunchPayment(user, params.id), { scope: 'pay', max: 15 });
