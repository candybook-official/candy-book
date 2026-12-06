import { AddressLookupTableProgram, ComputeBudgetProgram, PublicKey, SystemProgram, SYSVAR_INSTRUCTIONS_PUBKEY } from '@solana/web3.js';
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { query } from './db';
import { deployerKeypair, marketKeypair, treasuryPublicKey } from './keys';
import { buildTransaction, getConnection, sendSignedTransaction } from './solana';
import { getTokenMeta } from './token-market';

/*
 * One address lookup table for marketplace transactions. Programmable and compressed NFTs need many
 * accounts, and a sale also pays the seller, the royalty, the fee and the burn; together they can go
 * past Solana's transaction size. The table holds the accounts every such trade shares (programs,
 * $CANDYBOOK, the market and treasury), so each one takes 1 byte instead of 32.
 *
 * Only used when a trade doesn't fit without it. Created once, on first need, by the deployer wallet
 * (about 0.003 SOL of rent), and remembered in settings. A new one is made if the token changes.
 */

const KEY = 'market_lut';
let cached = null; // { mint, table }

const STATIC = [
  SystemProgram.programId,
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  ComputeBudgetProgram.programId,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  new PublicKey('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s'), // Token Metadata
  new PublicKey('auth9SigNpDKz4sJJ1DfCTuZrZNSAgh9sFD3rboVmgg'), // Token Auth Rules
  new PublicKey('eBJLFYPxJmMGKuFwpDWkzxZeUrad92kZRC5BJLpzyT9'), // Metaplex's default pNFT rule set
  new PublicKey('CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7'), // Metaplex Core
  new PublicKey('BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY'), // Bubblegum
  new PublicKey('cmtDvXumGCrqC1Age74AVPhSRVXJMd8PJS91L8KbNCK'), // SPL account compression
  new PublicKey('mcmt6YrQEMKw8Mw43FmpRLmf7BqRnFMKmAcbxE3xkAW'), // MPL account compression
  new PublicKey('noopb9bkMVfRPU8AsbpTUg8AQkHtKwMYZiFUjNRtMmV'), // SPL noop
  new PublicKey('mnoopTCrg4p8ry25e4bcWA9XZjbNjMTfgYVGGEdRsf3'), // MPL noop
];

async function addresses() {
  const meta = await getTokenMeta();
  const mint = new PublicKey(meta.mint);
  const program = new PublicKey(meta.tokenProgram);
  const market = marketKeypair().publicKey;
  const treasury = treasuryPublicKey();
  return {
    mint: meta.mint,
    list: [
      ...STATIC,
      mint,
      market,
      getAssociatedTokenAddressSync(mint, market, true, program),
      treasury,
      getAssociatedTokenAddressSync(mint, treasury, true, program),
    ],
  };
}

async function load(address) {
  const { value } = await getConnection().getAddressLookupTable(new PublicKey(address));
  return value;
}

/** Waits until a new table holds every address and has warmed up (it can be used from the slot after its last change). */
async function waitReady(address, count) {
  const c = getConnection();
  for (let i = 0; i < 40; i++) {
    const t = await load(address).catch(() => null);
    if (t && t.state.addresses.length >= count) {
      const slot = await c.getSlot('confirmed');
      if (slot > Number(t.state.lastExtendedSlot)) return t;
    }
    await new Promise((r) => setTimeout(r, 750));
  }
  throw new Error('The market lookup table is still activating. Try again in a moment.');
}

async function create(list) {
  const c = getConnection();
  const payer = deployerKeypair();
  const recentSlot = await c.getSlot('finalized');
  const [createIx, address] = AddressLookupTableProgram.createLookupTable({ authority: payer.publicKey, payer: payer.publicKey, recentSlot });
  const extendIx = AddressLookupTableProgram.extendLookupTable({ lookupTable: address, authority: payer.publicKey, payer: payer.publicKey, addresses: list });
  const built = await buildTransaction({ payer: payer.publicKey, instructions: [createIx, extendIx], computeUnits: 60_000, signers: [payer] });
  await sendSignedTransaction(built.transaction, payer.publicKey.toBase58());
  return waitReady(address, list.length);
}

/** The marketplace lookup table (AddressLookupTableAccount), made the first time it's needed. */
export async function marketLookupTable() {
  const { mint, list } = await addresses();
  if (cached?.mint === mint) return cached.table;
  const [row] = await query('SELECT v FROM settings WHERE k = ?', [KEY]);
  const saved = row ? JSON.parse(row.v) : null;
  if (saved?.mint === mint && saved.address) {
    const table = await load(saved.address).catch(() => null);
    if (table && table.state.addresses.length >= list.length) {
      cached = { mint, table };
      return table;
    }
  }
  const table = await create(list);
  await query('INSERT INTO settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [KEY, JSON.stringify({ mint, address: table.key.toBase58() })]);
  cached = { mint, table };
  return table;
}
