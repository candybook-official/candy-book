import { createHash } from 'node:crypto';
import { ComputeBudgetProgram, VersionedTransaction } from '@solana/web3.js';

/*
 * Proves a signed transaction is the one we prepared.
 *
 * Some wallets change a transaction before signing it when the user is its only signer: Phantom adds
 * its own safety checks (Lighthouse assertion instructions) and may set its own priority fee. Those
 * can't move anyone's money, so they're allowed. Everything else must be exactly what we prepared:
 * the fee payer, the blockhash, the signers and every other instruction (program, accounts and data,
 * in order). A transaction the server co-signed can't be changed at all, because its signature would
 * no longer match.
 */

const WALLET_ADDED = new Set([
  ComputeBudgetProgram.programId.toBase58(),
  'L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95', // Lighthouse (Phantom's transaction guard)
]);

/** sha256 of what a transaction does (see above), the same before and after a wallet's harmless changes. */
export function messageHash(txBase64) {
  const tx = VersionedTransaction.deserialize(Buffer.from(txBase64, 'base64'));
  const m = tx.message;
  const keys = m.staticAccountKeys.map((k) => k.toBase58());
  // Accounts loaded from lookup tables are named by table and position, so they stay the same however
  // many accounts the wallet adds.
  const lookups = m.addressTableLookups ?? [];
  const loaded = [
    ...lookups.flatMap((l) => l.writableIndexes.map((i) => `${l.accountKey.toBase58()}#${i}`)),
    ...lookups.flatMap((l) => l.readonlyIndexes.map((i) => `${l.accountKey.toBase58()}#${i}`)),
  ];
  const all = [...keys, ...loaded];
  const ixs = m.compiledInstructions
    .map((ix) => ({ program: all[ix.programIdIndex], accounts: ix.accountKeyIndexes.map((i) => all[i]), data: Buffer.from(ix.data).toString('base64') }))
    .filter((ix) => !WALLET_ADDED.has(ix.program));
  const canonical = JSON.stringify({
    version: m.version,
    payer: keys[0],
    blockhash: m.recentBlockhash,
    signers: keys.slice(0, m.header.numRequiredSignatures).sort(),
    ixs,
  });
  return createHash('sha256').update(canonical).digest('hex');
}
