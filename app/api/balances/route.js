import { limitIp } from '../../../lib/rate-limit';
import { PublicKey } from '@solana/web3.js';
import { getSolBalance, getTokenBalance, toPublicKey } from '../../../lib/solana';
import { getPrices } from '../../../lib/price';
import { tokenCa } from '../../../lib/config';

export const dynamic = 'force-dynamic';

// GET /api/balances?wallet=<address>
export async function GET(request) {
  const blocked = limitIp(request, 'balances', 120);
  if (blocked) return blocked;
  const owner = toPublicKey(new URL(request.url).searchParams.get('wallet'));
  if (!owner) return Response.json({ error: 'Invalid wallet address' }, { status: 400 });
  try {
    const [sol, token, prices] = await Promise.all([
      getSolBalance(owner),
      tokenCa ? getTokenBalance(owner, new PublicKey(tokenCa)) : { ui: 0, decimals: null },
      getPrices(),
    ]);
    return Response.json({
      wallet: owner.toBase58(),
      sol,
      solUsd: sol * prices.sol,
      token: token.ui,
      tokenUsd: token.ui * prices.token,
      prices,
    });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 502 });
  }
}
