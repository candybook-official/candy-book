import { route } from '../../../../../lib/api';
import { deleteProject, getProject, projectView, updateProject } from '../../../../../lib/ai/projects';

export const dynamic = 'force-dynamic';

export const GET = route(async ({ user, params }) => ({ project: await projectView(await getProject(user, params.id)) }), { scope: 'ai', max: 600 });

/** Body: { name?, description?, config? } */
export const PATCH = route(
  async ({ request, user, params }) => ({ project: await updateProject(user, params.id, await request.json().catch(() => ({}))) }),
  { scope: 'ai-edit', max: 600 }
);

export const DELETE = route(async ({ user, params }) => deleteProject(user, params.id), { scope: 'ai-delete', max: 30 });
