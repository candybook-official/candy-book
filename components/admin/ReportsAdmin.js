'use client';

import { useCallback, useEffect, useState } from 'react';
import { short, useApi } from '../client';
import Pager from '../Pager';
import Loader from '../Loader';
import Img from '../Img';

// Admin > Reports: collections people flagged (copies, scams, stolen art…). Look at it, then suspend it
// from Collections if needed, and mark the report done or dismiss it.
export default function ReportsAdmin() {
  const api = useApi();
  const [status, setStatus] = useState('OPEN');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(0);

  const load = useCallback(
    () =>
      api(`/api/admin/reports?status=${status}&page=${page}`)
        .then(setData)
        .catch((e) => setError(e.message)),
    [api, status, page]
  );
  useEffect(() => {
    load();
  }, [load]);

  async function mark(r, to) {
    setBusy(r.id);
    try {
      setData(await api('/api/admin/reports', { method: 'POST', body: { id: r.id, status: to, view: status } }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(0);
    }
  }

  if (error) return <p className="error">{error}</p>;
  return (
    <div className="stack">
      <div className="row wrap gap-xs" role="tablist" aria-label="Reports">
        {[
          ['OPEN', 'Open'],
          ['DONE', 'Done'],
          ['DISMISSED', 'Dismissed'],
        ].map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={status === k}
            className={`btn small-btn ${status === k ? 'primary' : 'ghost'}`}
            onClick={() => {
              setStatus(k);
              setPage(1);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {!data ? (
        <Loader label="Loading reports" />
      ) : !data.reports.length ? (
        <p className="note">{status === 'OPEN' ? 'No open reports.' : 'Nothing here.'}</p>
      ) : (
        <div className="market-table card">
          {data.reports.map((r) => (
            <div key={r.id} className="admin-row">
              <span className="market-name">
                {r.image ? <Img className="mini" src={r.image} alt="" /> : <span className="mini thumb-blank">🍬</span>}
                <span>
                  <a href={`/c/${r.slug}`} target="_blank" rel="noopener noreferrer">
                    <strong>{r.name}</strong>
                  </a>
                  <span className="note small block">
                    {data.reasons[r.reason] ?? r.reason}
                    {r.openCount > 1 ? ` · ${r.openCount} open reports` : ''}
                    {r.suspended ? ' · suspended' : ''} · by {short(r.reporter)} · {new Date(r.at).toLocaleDateString()}
                  </span>
                  {r.details && <span className="small block report-details">“{r.details}”</span>}
                </span>
              </span>
              <span className="row gap-s admin-actions">
                {status !== 'DONE' && (
                  <button type="button" className="btn small-btn primary" onClick={() => mark(r, 'DONE')} disabled={busy === r.id}>
                    Done
                  </button>
                )}
                {status !== 'DISMISSED' && (
                  <button type="button" className="btn small-btn ghost" onClick={() => mark(r, 'DISMISSED')} disabled={busy === r.id}>
                    Dismiss
                  </button>
                )}
                {status !== 'OPEN' && (
                  <button type="button" className="btn small-btn ghost" onClick={() => mark(r, 'OPEN')} disabled={busy === r.id}>
                    Reopen
                  </button>
                )}
              </span>
            </div>
          ))}
        </div>
      )}
      {data && <Pager page={data.page} pages={data.pages} onPage={setPage} />}
    </div>
  );
}
