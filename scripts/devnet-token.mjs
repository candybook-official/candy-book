// Creates a DEVNET test token that stands in for $CANDYBOOK while we build.
// Usage: npm run devnet-token -- [your-wallet-address]
// Mints 1,000,000,000 tokens (6 decimals, like pump.fun) to the treasury,
// plus 10,000,000 to the wallet you pass, so you can test the holder fee.
import dotenv from 'dotenv';
import bs58 from 'bs58';
import { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { createMint, getOrCreateAssociatedTokenAccount, mintTo } from '@solana/spl-token';

dotenv.config({ path: '.env.local' });

const rpc = process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com';
if (process.env.NEXT_PUBLIC_SOLANA_CLUSTER !== 'devnet' || /mainnet/i.test(rpc)) {
  console.error('Refusing to run: this script is for devnet only.');
  process.exit(1);
}

function keypair(name) {
  const secret = process.env[`${name}_SECRET_KEY`];
  if (!secret) {
    console.error(`${name}_SECRET_KEY is missing in .env.local (run: npm run wallets)`);
    process.exit(1);
  }
  return Keypair.fromSecretKey(bs58.decode(secret));
}

const connection = new Connection(rpc, 'confirmed');
const deployer = keypair('DEPLOYER');
const treasury = keypair('TREASURY');

const balance = await connection.getBalance(deployer.publicKey);
console.log(`Deployer ${deployer.publicKey.toBase58()} has ${balance / LAMPORTS_PER_SOL} SOL`);
if (balance < 0.05 * LAMPORTS_PER_SOL) {
  console.error('Fund the deployer with devnet SOL first: https://faucet.solana.com');
  process.exit(1);
}

const DECIMALS = 6;
const unit = 10n ** BigInt(DECIMALS);

const mint = await createMint(connection, deployer, deployer.publicKey, null, DECIMALS);
console.log(`Test token: ${mint.toBase58()}`);

const treasuryAta = await getOrCreateAssociatedTokenAccount(connection, deployer, mint, treasury.publicKey);
await mintTo(connection, deployer, mint, treasuryAta.address, deployer, 1_000_000_000n * unit);
console.log('Minted 1,000,000,000 to the treasury');

const test = process.argv[2];
if (test) {
  const owner = new PublicKey(test);
  const ata = await getOrCreateAssociatedTokenAccount(connection, deployer, mint, owner);
  await mintTo(connection, deployer, mint, ata.address, deployer, 10_000_000n * unit);
  console.log(`Minted 10,000,000 to ${owner.toBase58()}`);
}

console.log(`\nAdd to .env.local:\nNEXT_PUBLIC_TOKEN_CA=${mint.toBase58()}`);
