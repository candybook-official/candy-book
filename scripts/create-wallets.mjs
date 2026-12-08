// Generates the server wallets and prints env lines to paste into .env.local.
// Usage: npm run wallets            (all of them)
//        npm run wallets -- MARKET  (only the ones named)
// Keep the output private. Run it once per environment (devnet locally, mainnet on the VPS).
import { Keypair } from '@solana/web3.js';
import bs58 from 'bs58';

const names = [
  ['SERVER_SIGNER', 'co-signs every mint (Candy Guard third-party signer)'],
  ['TREASURY', 'receives the treasury half of fees'],
  ['ESCROW', 'holds Protected collections’ proceeds'],
  ['POOL', 'holds bonding-curve pool NFTs and tokens'],
  ['DEPLOYER', 'pays SOL rent to deploy Candy Machines'],
  ['MARKET', 'holds listed NFTs and the tokens locked in offers'],
  ['AI_VAULT', 'receives every AI generator credit top-up'],
];

const only = process.argv.slice(2).map((a) => a.toUpperCase());
const chosen = only.length ? names.filter(([n]) => only.includes(n)) : names;

console.log('# Paste into .env.local — never commit these\n');
for (const [name, purpose] of chosen) {
  const kp = Keypair.generate();
  console.log(`# ${name}: ${purpose}`);
  console.log(`# address ${kp.publicKey.toBase58()}`);
  if (name === 'AI_VAULT') console.log(`${name}_PUBLIC_KEY=${kp.publicKey.toBase58()}`);
  console.log(`${name}_SECRET_KEY=${bs58.encode(kp.secretKey)}\n`);
}
