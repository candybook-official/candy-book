import { limitIp } from '../../../lib/rate-limit';
import { reportError } from '../../../lib/ops';

export const dynamic = 'force-dynamic';

/** The error pages send what broke in the browser here, so the team hears about it. Body: { message, stack, digest, page }. */
export async function POST(request) {
  const blocked = limitIp(request, 'client-error', 10);
  if (blocked) return blocked;
  const b = await request.json().catch(() => null);
  if (b && typeof b === 'object') {
    const err = new Error(String(b.message ?? 'Unknown error').slice(0, 500));
    err.stack = `${err.message}\n${String(b.stack ?? '').slice(0, 2000)}`;
    let page = String(b.page ?? '').slice(0, 200);
    try {
      page = new URL(page).pathname;
    } catch {
      // keep what was sent
    }
    reportError(err, { kind: 'client', path: page || 'a page', digest: b.digest ? String(b.digest).slice(0, 40) : undefined });
  }
  return new Response(null, { status: 204 });
}
