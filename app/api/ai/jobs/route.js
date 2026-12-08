import { route } from '../../../../lib/api';
import { listJobs } from '../../../../lib/ai/jobs';

export const dynamic = 'force-dynamic';

/** GET ?page=N (history, newest first) or ?ids=a,b,c (to follow runs in progress). */
export const GET = route(
  async ({ request, user }) => {
    const sp = new URL(request.url).searchParams;
    return { jobs: await listJobs(user, { page: sp.get('page'), ids: sp.get('ids') }) };
  },
  { scope: 'ai', max: 240 }
);
