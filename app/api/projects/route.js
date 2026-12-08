import { route } from '../../../lib/api';
import { addProject, listProjects } from '../../../lib/projects';

export const dynamic = 'force-dynamic';

/** GET ?page=&q= : listed projects (outside collections), 20 a page. */
export const GET = route(
  async ({ request }) => {
    const u = new URL(request.url).searchParams;
    return listProjects(u.get('page'), 20, u.get('q') ?? '');
  },
  { auth: false }
);

/** Body: { address } adds an outside collection (anyone signed in). Returns the project and who can claim it. */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    return addProject(user, typeof b.address === 'string' ? b.address.slice(0, 64) : '');
  },
  { auth: true, scope: 'project-add', max: 20 }
);
