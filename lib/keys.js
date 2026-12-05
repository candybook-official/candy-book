import bs58 from 'bs58';
import { Keypair } from '@solana/web3.js';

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
/** The marketplace: holds listed NFTs and the $CANDYBOOK locked in offers (signs sales, cancels, accepts). */
export const marketKeypair = () => load('MARKET');
