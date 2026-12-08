'use client';

import { useCallback, useEffect, useState } from 'react';
import { short, solscanAccount, useApi, useConfirm, usd } from '../client';
import Pager from '../Pager';
import Loader from '../Loader';
import Img from '../Img';

// Admin > Raffles: every raffle, newest first, with hide / show. Hidden raffles drop out of the lists and
// can't sell tickets, but still draw and pay out (people already paid in).
export default function RafflesAdmin() {
  const api = useApi();
  const [data, setData] = useState(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [confirm, confirmUi] = useConfirm();

  const load = useCallback(
    () =>
      api(`/api/admin/raffles?page=${page}`)
        .then(setData)
        .catch((e) => setError(e.message)),
    [api, page]
  );
  useEffect(() => {
    load();
  }, [load]);

  async function toggle(r) {
    if (!r.hidden && !(await confirm({ title: 'Hide this raffle?', text: `"${r.title}" drops out of the lists and stops selling tickets. It still draws and pays out at the end.`, ok: 'Hide', danger: true }))) return;
    setBusy(r.id);
    try {
      await api('/api/admin/raffles', { method: 'POST', body: { id: r.id, hidden: !r.hidden } });
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }

  if (error) return <p className="error">{error}</p>;
  if (!data) return <Loader label="Loading raffles" />;
  return (
    <div className="stack">
      {confirmUi}
      <p className="note small">
        Raffle wallet (holds prizes and ticket money until they&apos;re claimed):{' '}
        <a href={solscanAccount(data.wallet)} target="_blank" rel="noopener noreferrer" className="mono">
          {data.wallet}
        </a>
        . Keep about 0.01 SOL in it.
      </p>
      {!data.raffles.length ? (
        <p className="note">No raffles yet.</p>
      ) : (
        <div className="market-table card">
          {data.raffles.map((r) => (
            <div key={r.id} className="admin-row">
              <span className="market-name">
                {r.image ? <Img className="mini" src={r.image} alt="" /> : <span className="mini thumb-blank">🎟️</span>}
                <span>
                  <a href={`/raffles/${r.id}`} target="_blank" rel="noopener noreferrer">
                    <strong>{r.title}</strong>
                  </a>
                  <span className="note small block">
                    {r.status.toLowerCase()} · {r.prize} · {usd(r.ticketUsd)} · {r.sold}/{r.maxTickets} sold · by {short(r.creator)}
                    {r.hidden ? ' · hidden' : ''}
                  </span>
                </span>
              </span>
              <span className="row gap-s admin-actions">
                <button type="button" className="btn small-btn ghost" onClick={() => toggle(r)} disabled={busy === r.id}>
                  {r.hidden ? 'Show' : 'Hide'}
                </button>
              </span>
            </div>
          ))}
        </div>
      )}
      <Pager page={data.page} pages={data.pages} onPage={setPage} />
    </div>
  );
}
