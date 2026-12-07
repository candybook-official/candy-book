import { clientIp } from '../../../../../lib/api-gate';
import { limit } from '../../../../../lib/rate-limit';
import { countClick } from '../../../../../lib/featured';

export const dynamic = 'force-dynamic';

/** POST: counts a click on a featured banner's button (at most 3 per visitor per banner an hour). */
export async function POST(request, { params }) {
  const { id } = await params;
  const n = Number(id) || 0;
  if (n > 0 && limit('featured-click', `${clientIp(request)}:${n}`, 3, 3_600_000).ok) {
    await countClick(n).catch(() => {});
  }
  return new Response(null, { status: 204 });
}
