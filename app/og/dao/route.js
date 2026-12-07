import { Candy, Wordmark, ogCard } from '../../../lib/og-card';
import { overview } from '../../../lib/dao';

export const dynamic = 'force-dynamic';

const pill = (bg) => ({ display: 'flex', padding: '6px 22px', borderRadius: 999, background: bg, border: '4px solid #3A2140', fontSize: 30 });

/** GET /og/dao : the DAO link preview — logo, "DAO" badge, the collection and live numbers. */
export async function GET() {
  const ov = await overview().catch(() => null);
  const s = ov?.ready ? ov.stats : null;
  return ogCard(
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 26 }}>
        <Candy size={170} />
        <Wordmark size={104} />
        <div style={{ display: 'flex', fontSize: 64, padding: '4px 28px', borderRadius: 26, background: '#B9A6FF', border: '6px solid #3A2140', transform: 'rotate(-4deg)' }}>DAO</div>
      </div>
      <div style={{ fontSize: 46 }}>{ov?.ready ? `Holders of ${ov.collection.name.slice(0, 28)} decide` : 'Holders decide'}</div>
      {s && (
        <div style={{ display: 'flex', gap: 16 }}>
          <span style={pill('#FFE27A')}>{s.holders.toLocaleString('en-US')} holders</span>
          <span style={pill('#7FE3C4')}>{s.power.toLocaleString('en-US')} votes</span>
          <span style={pill('#FFD3E6')}>Free to vote</span>
        </div>
      )}
    </div>
  );
}
