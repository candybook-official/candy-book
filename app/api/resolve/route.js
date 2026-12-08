import { route } from '../../../lib/api';
import { NameError, resolveName } from '../../../lib/sns';

export const dynamic = 'force-dynamic';

/** GET ?name=devswitch.sol : { name, address } — the wallet a Solana name points to (shown next to address fields). */
export const GET = route(
  async ({ request }) => {
    const name = String(new URL(request.url).searchParams.get('name') ?? '').trim().slice(0, 120);
    try {
      return { name: name.toLowerCase(), address: await resolveName(name) };
    } catch (e) {
      if (e instanceof NameError) return { name: name.toLowerCase(), address: null, error: e.message };
      throw e;
    }
  },
  { scope: 'resolve', max: 120 }
);
