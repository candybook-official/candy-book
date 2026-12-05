import { Candy, Wordmark, ogCard } from '../../lib/og-card';

/** GET /og : the Candybook link-preview card. */
export async function GET() {
  return ogCard(
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 18 }}>
      <Candy size={220} />
      <Wordmark size={120} />
      <div style={{ fontSize: 44 }}>The sweetest NFT launchpad on Solana</div>
    </div>
  );
}
