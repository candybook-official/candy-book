import { Candy, Wordmark, ogCard } from '../../../../../lib/og-card';
import { getProposal } from '../../../../../lib/dao';
import { siteUrl } from '../../../../../lib/meta';

export const dynamic = 'force-dynamic';

const STATE = {
  active: ['Voting now', '#7FE3C4'],
  passed: ['Passed', '#7FE3C4'],
  executed: ['Passed · done', '#7FE3C4'],
  failed: ['Did not pass', '#FFD3E6'],
  'no-quorum': ['No quorum', '#FFD3E6'],
  cancelled: ['Cancelled', '#FFD3E6'],
};
const BAR = ['#FF8FC2', '#7FE3C4', '#B9A6FF', '#FFE27A', '#8FD3FF', '#FFB38A'];

/** GET /og/dao/p/:id : a proposal's link preview — title, state and the leading results. */
export async function GET(_req, { params }) {
  const { id } = await params;
  const v = await getProposal(id).catch(() => null);
  if (!v || !STATE[v.phase]) return Response.redirect(`${siteUrl}/og/dao`, 302);
  const t = v.tally;
  const rows = t.options
    .map((o, i) => ({ ...o, i }))
    .filter((o) => !o.abstain)
    .sort((a, b) => b.power - a.power)
    .slice(0, 3);
  const [label, bg] = STATE[v.phase];
  try {
    return await ogCard(
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', padding: '40px 64px', gap: 22 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <Candy size={84} />
          <Wordmark size={48} />
          <div style={{ display: 'flex', fontSize: 30, padding: '2px 16px', borderRadius: 14, background: '#B9A6FF', border: '4px solid #3A2140' }}>DAO</div>
          <div style={{ display: 'flex', marginLeft: 'auto', fontSize: 30, padding: '4px 20px', borderRadius: 999, background: bg, border: '4px solid #3A2140' }}>{label}</div>
        </div>
        <div style={{ display: 'flex', fontSize: v.title.length > 60 ? 50 : 62, lineHeight: 1.1 }}>{v.title.slice(0, 110)}</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 'auto' }}>
          {rows.map((o) => {
            const pct = t.voted ? Math.round((o.power / t.voted) * 100) : 0;
            return (
              <div key={o.i} style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
                <div style={{ display: 'flex', width: 260, fontSize: 30 }}>{o.label.slice(0, 16)}</div>
                <div style={{ display: 'flex', flex: 1, height: 34, borderRadius: 999, border: '4px solid #3A2140', background: '#fff', overflow: 'hidden' }}>
                  <div style={{ display: 'flex', width: `${Math.max(pct, 2)}%`, background: BAR[o.i % 6] }} />
                </div>
                <div style={{ display: 'flex', width: 100, fontSize: 30, justifyContent: 'flex-end' }}>{pct}%</div>
              </div>
            );
          })}
          <div style={{ display: 'flex', fontSize: 26, color: '#6B5470' }}>
            {`${t.voters.toLocaleString('en-US')} voters · ${t.voted.toLocaleString('en-US')} votes · quorum ${t.quorumMet ? 'reached' : `${v.quorumPct}%`}`}
          </div>
        </div>
      </div>
    );
  } catch {
    return Response.redirect(`${siteUrl}/og/dao`, 302);
  }
}
