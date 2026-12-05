import { createHash } from 'node:crypto';
import { VersionedTransaction } from '@solana/web3.js';

/** sha256 of a transaction's message: proves a signed transaction is exactly the one we prepared. */
export function messageHash(txBase64) {
  const tx = VersionedTransaction.deserialize(Buffer.from(txBase64, 'base64'));
  return createHash('sha256').update(Buffer.from(tx.message.serialize())).digest('hex');
}
