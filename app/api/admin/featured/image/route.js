import { route } from '../../../../../lib/api';
import { requireAdmin } from '../../../../../lib/admin';
import { uploadFeaturedImage } from '../../../../../lib/featured';

export const dynamic = 'force-dynamic';

/** PUT (the raw image as the body): stores a banner image on the CDN. Returns { url }. */
export const PUT = route(
  async ({ request, user }) => {
    requireAdmin(user);
    return { url: await uploadFeaturedImage(request) };
  },
  { scope: 'admin', max: 30 }
);
