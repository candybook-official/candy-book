import { route } from '../../../lib/api';
import { liveFeatured } from '../../../lib/featured';

export const dynamic = 'force-dynamic';

/** GET: the featured project banners showing now, in order (the home page's "Featured projects", for the app). */
export const GET = route(async () => ({ items: await liveFeatured() }), { auth: false, scope: 'featured', max: 120 });
