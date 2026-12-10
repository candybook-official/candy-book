'use client';

import { useCallback, useEffect, useState } from 'react';
import { short, useApi, useConfirm } from '../client';
import Loader from '../Loader';

const toLocal = (d) => (d ? new Date(new Date(d).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');

// Admin > Points: seasons (name, dates, rewards text shown on /leaderboard) and each season's results, where
// you note what you paid each winner (sent by hand from the treasury).
export default function PointsAdmin() {
  const api = useApi();
  const [list, setList] = useState(null);
  const [edit, setEdit] = useState(null);
  const [open, setOpen] = useState(null);
  const [results, setResults] = useState(null);
  const [error, setError] = useState('');
  const [confirm, confirmUi] = useConfirm();

  const load = useCallback(
    () =>
      api('/api/admin/points')
        .then((d) => setList(d.seasons))
        .catch((e) => setError(e.message)),
    [api]
  );
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (!open) return;
    setResults(null);
    api(`/api/admin/points?season=${open}`)
      .then(setResults)
      .catch((e) => setError(e.message));
  }, [api, open]);

  async function save(e) {
    e.preventDefault();
    try {
      const d = await api('/api/admin/points', { method: 'POST', body: { action: 'save', ...edit, startsAt: new Date(edit.startsAt).toISOString(), endsAt: new Date(edit.endsAt).toISOString() } });
      setList(d.seasons);
      setEdit(null);
    } catch (err) {
      setError(err.message);
    }
  }
  async function remove(s) {
    if (!(await confirm({ title: `Delete ${s.name}?`, text: 'Its payout notes go too. Points themselves are worked out from activity, so nothing else changes.', ok: 'Delete', danger: true }))) return;
    const d = await api('/api/admin/points', { method: 'POST', body: { action: 'delete', id: s.id } });
    setList(d.seasons);
    if (open === s.id) setOpen(null);
  }
  async function paid(r) {
    const amount = window.prompt(`Amount paid to ${short(r.wallet)} (e.g. 50,000 $CANDYBOOK)`, results.payouts[r.wallet]?.amount ?? '');
    if (amount == null) return;
    const signature = window.prompt('Transaction signature (optional)', results.payouts[r.wallet]?.signature ?? '') ?? '';
    setResults(await api('/api/admin/points', { method: 'POST', body: { action: 'paid', id: open, wallet: r.wallet, place: r.place, points: r.points, amount, signature } }));
  }

  if (error) return <p className="error">{error}</p>;
  if (!list) return <Loader label="Loading seasons" />;
  return (
    <div className="stack">
      {confirmUi}
      <p className="note small">
        Points: 1 per $1 spent minting, buying and on raffle tickets, ½ per $1 sold, counted between a season&apos;s dates. Rewards are sent by hand: note each payment here.
      </p>
      <button type="button" className="btn primary fit" onClick={() => setEdit({ name: '', startsAt: toLocal(new Date()), endsAt: toLocal(new Date(Date.now() + 30 * 86400_000)), rewards: '' })}>
        New season
      </button>
      {edit && (
        <form className="card stack" onSubmit={save}>
          <label className="field">
            <span className="label">Name</span>
            <input className="input" maxLength={60} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Season 1" />
          </label>
          <div className="grid2">
            <label className="field">
              <span className="label">Starts</span>
              <input className="input" type="datetime-local" value={edit.startsAt} onChange={(e) => setEdit({ ...edit, startsAt: e.target.value })} />
            </label>
            <label className="field">
              <span className="label">Ends</span>
              <input className="input" type="datetime-local" value={edit.endsAt} onChange={(e) => setEdit({ ...edit, endsAt: e.target.value })} />
            </label>
          </div>
          <label className="field">
            <span className="label">Rewards (shown on the leaderboard)</span>
            <input className="input" maxLength={500} value={edit.rewards} onChange={(e) => setEdit({ ...edit, rewards: e.target.value })} placeholder="Top 10 share 1,000,000 $CANDYBOOK" />
          </label>
          <div className="row">
            <button type="button" className="btn ghost grow" onClick={() => setEdit(null)}>
              Cancel
            </button>
            <button type="submit" className="btn primary grow">
              Save
            </button>
          </div>
        </form>
      )}
      {!list.length ? (
        <p className="note">No seasons yet.</p>
      ) : (
        <div className="market-table card">
          {list.map((s) => (
            <div key={s.id} className="admin-row">
              <span>
                <strong>{s.name}</strong>
                <span className="note small block">
                  {new Date(s.startsAt).toLocaleString()} – {new Date(s.endsAt).toLocaleString()}
                  {s.live ? ' · live' : ''}
                  {s.rewards ? ` · ${s.rewards}` : ''}
                </span>
              </span>
              <span className="row gap-s admin-actions">
                <button type="button" className="btn small-btn ghost" onClick={() => setOpen(open === s.id ? null : s.id)}>
                  {open === s.id ? 'Hide results' : 'Results'}
                </button>
                <button type="button" className="btn small-btn ghost" onClick={() => setEdit({ id: s.id, name: s.name, startsAt: toLocal(s.startsAt), endsAt: toLocal(s.endsAt), rewards: s.rewards ?? '' })}>
                  Edit
                </button>
                <button type="button" className="btn small-btn ghost" onClick={() => remove(s)}>
                  Delete
                </button>
              </span>
            </div>
          ))}
        </div>
      )}
      {open &&
        (!results ? (
          <Loader small label="Adding up points" />
        ) : (
          <div className="card stack">
            <strong>
              {results.season?.name}: {results.players ?? 0} players
            </strong>
            {!results.rows.length ? (
              <p className="note">No points yet.</p>
            ) : (
              <div className="market-table">
                {results.rows.map((r) => {
                  const p = results.payouts[r.wallet];
                  return (
                    <div key={r.wallet} className="admin-row">
                      <span className="small">
                        <strong>#{r.place}</strong>{' '}
                        <a href={`/u/${r.wallet}`} target="_blank" rel="noopener noreferrer" className="mono">
                          {r.handle ? `@${r.handle}` : r.wallet}
                        </a>{' '}
                        · {r.points.toLocaleString()} pts
                        {p?.paidAt ? <span className="note"> · paid {p.amount}</span> : null}
                      </span>
                      <button type="button" className={`btn small-btn ${p?.paidAt ? 'ghost' : 'primary'}`} onClick={() => paid(r)}>
                        {p?.paidAt ? 'Edit payment' : 'Mark paid'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ))}
    </div>
  );
}
