import { getRequestUser } from '../../../../lib/users';
import { limit, tooMany } from '../../../../lib/rate-limit';
import { prepareBuy, prepareSell, prepareWithdraw, WalletError } from '../../../../lib/wallet-ops';

export const dynamic = 'force-dynamic';

/** Builds a buy / sell / withdraw transaction for the signed-in user's wallet to sign. */
export async function POST(request) {
  const user = await getRequestUser(request);
  if (!user) return Response.json({ error: 'Sign in first' }, { status: 401 });
  const rl = limit('wallet', user.id);
  if (!rl.ok) return tooMany(rl);
  const b = await request.json().catch(() => null);
  try {
    if (b?.action === 'buy') return Response.json(await prepareBuy(user, Number(b.cents), { exact: b.exact === true }));
    if (b?.action === 'sell') return Response.json(await prepareSell(user, b.all ? null : Number(b.cents), !!b.all));
    if (b?.action === 'withdraw' && (b.asset === 'SOL' || b.asset === 'TOKEN') && typeof b.to === 'string' && typeof b.amount === 'string') {
      return Response.json(await prepareWithdraw(user, b.asset, b.to.slice(0, 64), b.amount.slice(0, 40)));
    }
    return Response.json({ error: 'Bad request' }, { status: 400 });
  } catch (e) {
    if (e instanceof WalletError) return Response.json({ error: e.message }, { status: 400 });
    console.error('wallet/prepare', e);
    return Response.json({ error: "Couldn't prepare the transaction. Try again." }, { status: 500 });
  }
}
