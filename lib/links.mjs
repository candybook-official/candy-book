// Explorer links that follow NEXT_PUBLIC_SOLANA_CLUSTER (server and browser).
const devnet = () => process.env.NEXT_PUBLIC_SOLANA_CLUSTER !== 'mainnet';

export const solscanAccountUrl = (a) => `https://solscan.io/account/${a}${devnet() ? '?cluster=devnet' : ''}`;
