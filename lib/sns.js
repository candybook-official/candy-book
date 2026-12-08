import { resolve } from '@bonfida/spl-name-service';
import { cluster } from './config';
import { getConnection, isWalletAddress } from './solana';
import { isDomainName } from './collection-rules.mjs';

/*
 * Solana names → wallet addresses, for every place that takes a wallet (send, payouts, allowlists,
 * airdrops, DAO payouts and delegation, search).
 *
 * Solana Name Service names resolve on chain through the official SDK. Since SNS's 2026 upgrade, names
 * registered before it work as "name.sns", and the SDK no longer resolves "name.sol" (the new .sol names
 * live in a separate registry that wallets don't support yet). People still type "name.sol", so a ".sol"
 * name is looked up as its ".sns" twin: the same SNS registry entry those names always pointed to. The
 * address is always shown before anything is signed.
 */

export class NameError extends Error {}

const TTL = 5 * 60_000;
const cache = (globalThis.__cbSns ??= new Map());

/** "DevSwitch.SOL " → "devswitch.sns" (the name the SDK resolves). */
function snsForm(name) {
  return `${name.trim().toLowerCase().replace(/\.(sol|sns)$/, '')}.sns`;
}

/** Resolves one name ("devswitch.sol" / "devswitch.sns") to its wallet. Throws a readable NameError. */
export async function resolveName(name) {
  const raw = String(name ?? '').trim();
  if (!isDomainName(raw)) throw new NameError(`"${raw}" isn't a Solana name`);
  if (cluster !== 'mainnet') throw new NameError('Solana names only work on mainnet. Paste the wallet address.');
  const key = snsForm(raw);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) {
    if (hit.address) return hit.address;
    throw new NameError(hit.error);
  }
  try {
    const pk = await resolve(getConnection(), key, { allowPda: false });
    const address = pk.toBase58();
    cache.set(key, { at: Date.now(), address });
    return address;
  } catch (e) {
    const kind = String(e?.type ?? e?.name ?? e?.message ?? '');
    let error;
    if (/DomainDoesNotExist|does not exist/i.test(kind)) error = `${raw} isn't registered`;
    else if (/PdaOwnerNotAllowed/i.test(kind)) error = `${raw} points to a program, not a wallet. Paste the wallet address instead.`;
    else if (/CouldNotFindNftOwner/i.test(kind)) error = `Couldn't find who holds ${raw} right now`;
    else if (/Unsupported/i.test(kind)) error = `${raw} can't be looked up. Paste the wallet address instead.`;
    else {
      // RPC trouble: don't remember it.
      throw new NameError(`Couldn't look up ${raw} right now. Try again or paste the wallet address.`);
    }
    cache.set(key, { at: Date.now(), error });
    throw new NameError(error);
  }
}

/** A wallet address as typed, or the wallet a name points to. Throws NameError for names that don't resolve. */
export async function toWallet(input) {
  const v = String(input ?? '').trim();
  if (isWalletAddress(v)) return v;
  if (isDomainName(v)) return resolveName(v);
  return v; // not an address or a name: let the caller's own check reject it
}

/** Resolves many names at once (a few at a time). Returns Map(name → address); unknown names throw. */
export async function resolveNames(names) {
  const list = [...new Set(names.map((n) => String(n).trim()).filter(isDomainName))];
  if (list.length > 300) throw new NameError('Up to 300 names at once. Paste wallet addresses for the rest.');
  const out = new Map();
  const failed = [];
  for (let i = 0; i < list.length; i += 6) {
    const part = list.slice(i, i + 6);
    const res = await Promise.allSettled(part.map((n) => resolveName(n)));
    res.forEach((r, j) => {
      if (r.status === 'fulfilled') out.set(part[j], r.value);
      else failed.push(r.reason?.message ?? part[j]);
    });
  }
  if (failed.length) throw new NameError(failed.length === 1 ? failed[0] : `${failed[0]} (and ${failed.length - 1} more)`);
  return out;
}

/**
 * A list of "wallet[,count]" lines with any names swapped for their wallets (allowlists, airdrops).
 * Lines and extra columns are kept as they were.
 */
export async function resolveNamesInLines(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const firsts = lines.map((l) => l.trim().split(/[,;\t ]+/)[0]?.replace(/^"|"$/g, '') ?? '');
  const map = await resolveNames(firsts);
  if (!map.size) return String(text ?? '');
  return lines
    .map((l, i) => {
      const f = firsts[i];
      if (!map.has(f)) return l;
      return l.replace(f, map.get(f));
    })
    .join('\n');
}
