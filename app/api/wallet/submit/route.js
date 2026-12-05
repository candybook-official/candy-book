import { getRequestUser } from '../../../../lib/users';
import { limit, tooMany } from '../../../../lib/rate-limit';
import { submitWalletTx, WalletError } from '../../../../lib/wallet-ops';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/** Body: { id, signed }. Sends the wallet-signed transaction and waits for confirmation. */
export async function POST(request) {
  const user = await getRequestUser(request);
  if (!user) return Response.json({ error: 'Sign in first' }, { status: 401 });
  const rl = limit('wallet', user.id);
  if (!rl.ok) return tooMany(rl);
  const b = await request.json().catch(() => ({}));
  if (!b.id || !b.signed || b.signed.length > 4000) return Response.json({ error: 'Bad request' }, { status: 400 });
  try {
    const signature = await submitWalletTx(user, b.id, b.signed);
    return Response.json({ ok: true, signature });
  } catch (e) {
    if (e instanceof WalletError) return Response.json({ error: e.message }, { status: 400 });
    console.error('wallet/submit', e);
    return Response.json({ error: "Couldn't send the transaction" }, { status: 500 });
  }
}
