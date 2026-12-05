import { getPrices } from '../../../lib/price';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return Response.json(await getPrices());
  } catch (e) {
    return Response.json({ error: e.message }, { status: 502 });
  }
}
