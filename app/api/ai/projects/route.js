import { route } from '../../../../lib/api';
import { createProject, listProjects, readyProjects } from '../../../../lib/ai/projects';

export const dynamic = 'force-dynamic';

/** GET: your generator collections (?ready=1: only those with a zip ready to launch). */
export const GET = route(
  async ({ request, user }) => (new URL(request.url).searchParams.get('ready') ? { projects: await readyProjects(user) } : { projects: await listProjects(user) }),
  { scope: 'ai', max: 600 }
);

/** Body: { name, mode: traits | variations | freeform, description? } */
export const POST = route(async ({ request, user }) => ({ project: await createProject(user, await request.json().catch(() => ({}))) }), { scope: 'ai-create', max: 30 });
