// Jupiter swap aggregator (ported from OF On Chain): used when pump.fun's own markets can't take
// the trade. JUPITER_API_KEY (free at portal.jup.ag) uses api.jup.ag; without it the public,
// rate-limited lite-api.jup.ag is used.

export const JUP_SOL_MINT = 'So11111111111111111111111111111111111111112';

function base() {
  return process.env.JUPITER_API_KEY ? 'https://api.jup.ag/swap/v1' : 'https://lite-api.jup.ag/swap/v1';
}
function headers(json = false) {
  const h = { Accept: 'application/json' };
  if (json) h['Content-Type'] = 'application/json';
  if (process.env.JUPITER_API_KEY) h['x-api-key'] = process.env.JUPITER_API_KEY;
  return h;
}

export class JupiterError extends Error {}

async function call(url, init) {
  let res;
  try {
    res = await fetch(url, { ...init, cache: 'no-store', signal: AbortSignal.timeout(10_000) });
  } catch (e) {
    throw new JupiterError(`Jupiter unreachable: ${e.message}`);
  }
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {}
  if (!res.ok) throw new JupiterError(`Jupiter ${res.status}: ${body?.error ?? text.slice(0, 200)}`);
  return body;
}

export async function jupiterQuote(inputMint, outputMint, amount, slippagePct) {
  const q = new URLSearchParams({
    inputMint,
    outputMint,
    amount: amount.toString(),
    slippageBps: String(Math.max(1, Math.round(slippagePct * 100))),
    restrictIntermediateTokens: 'true',
  });
  const quote = await call(`${base()}/quote?${q}`, { headers: headers() });
  if (!quote?.outAmount || BigInt(quote.outAmount) <= 0n) throw new JupiterError('Jupiter found no route for this token');
  return quote;
}

export async function jupiterSwapTx(quote, user) {
  const r = await call(`${base()}/swap`, {
    method: 'POST',
    headers: headers(true),
    body: JSON.stringify({
      quoteResponse: quote,
      userPublicKey: user,
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true,
      prioritizationFeeLamports: { priorityLevelWithMaxLamports: { maxLamports: 2_000_000, priorityLevel: 'high' } },
    }),
  });
  if (!r.swapTransaction) throw new JupiterError("Jupiter didn't return a transaction");
  return { transaction: r.swapTransaction, feeLamports: 5000 + Number(r.prioritizationFeeLamports ?? 0) };
}

export async function jupiterCanTrade(mint) {
  try {
    await jupiterQuote(JUP_SOL_MINT, mint, 10_000_000n, 5);
    return true;
  } catch {
    return false;
  }
}
