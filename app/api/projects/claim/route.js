import { route } from '../../../../lib/api';
import { claimInfo, claimProject } from '../../../../lib/projects';

export const dynamic = 'force-dynamic';

/** GET ?slug= : who can claim the project, and the message for the signed-in wallet to sign. */
export const GET = route(async ({ request, user }) => claimInfo(user, new URL(request.url).searchParams.get('slug')), { scope: 'project-claim', max: 60 });

/** Body: { slug, issued, signature } claims it (the wallet must be the update authority or a verified creator). */
export const POST = route(
  async ({ request, user }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    return claimProject(user, String(b.slug ?? ''), { issued: b.issued, signature: b.signature });
  },
  { scope: 'project-claim', max: 20 }
);
