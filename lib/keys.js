import { createHash } from 'node:crypto';
import bs58 from 'bs58';
import { Keypair, PublicKey } from '@solana/web3.js';

// Server wallets (from `npm run wallets`). The secret keys only ever live in .env.local.
const cache = new Map();

function load(name) {
  if (cache.has(name)) return cache.get(name);
  const secret = process.env[`${name}_SECRET_KEY`];
  if (!secret) throw new Error(`${name}_SECRET_KEY is not set`);
  const kp = Keypair.fromSecretKey(bs58.decode(secret.trim()));
  cache.set(name, kp);
  return kp;
}

/** Holds each creator's SOL deposit and sends the deploy / close transactions with it. */
export const deployerKeypair = () => load('DEPLOYER');
/** Co-signs every mint (the Candy Guard's third-party signer). */
export const serverSignerKeypair = () => load('SERVER_SIGNER');
/** Receives the treasury half of fees. */
export const treasuryPublicKey = () => load('TREASURY').publicKey;
/** The Candybook pool: holds the pool's $CANDYBOOK and the NFTs sold to it (signs pool payouts). */
export const poolKeypair = () => load('POOL');
/** Holds Protected launches' mint money until it is released to the creator. */
export const escrowKeypair = () => load('ESCROW');
/**
 * The AI vault: receives every AI credit top-up in full. Only its address is needed to receive;
 * AI_VAULT_PUBLIC_KEY (when set) must match AI_VAULT_SECRET_KEY.
 */
export function aiVaultPublicKey() {
  const pub = (process.env.AI_VAULT_PUBLIC_KEY || '').trim();
  if (process.env.AI_VAULT_SECRET_KEY) {
    const kp = load('AI_VAULT');
    if (pub && pub !== kp.publicKey.toBase58()) throw new Error('AI_VAULT_PUBLIC_KEY does not match AI_VAULT_SECRET_KEY');
    return kp.publicKey;
  }
  if (pub) return new PublicKey(pub);
  throw new Error('AI_VAULT_SECRET_KEY is not set');
}
/** The marketplace: holds listed NFTs and the $CANDYBOOK locked in offers (signs sales, cancels, accepts). */
export const marketKeypair = () => load('MARKET');

/**
 * Raffles: holds raffle prizes and ticket money until the draw is settled (signs claims and refunds).
 * Derived from the MARKET secret with its own label, so it needs no key of its own in .env.local but is a
 * separate address: raffle prizes never mix with listed NFTs. RAFFLE_SECRET_KEY, when set, is used instead
 * (keep it set to the same wallet for as long as raffles hold anything).
 */
export function raffleKeypair() {
  if (cache.has('RAFFLE')) return cache.get('RAFFLE');
  if (process.env.RAFFLE_SECRET_KEY) return load('RAFFLE');
  const seed = createHash('sha256').update('candybook:raffle-wallet:v1').update(marketKeypair().secretKey).digest();
  const kp = Keypair.fromSeed(seed);
  cache.set('RAFFLE', kp);
  return kp;
}
