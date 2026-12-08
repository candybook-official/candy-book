'use client';

import { useCallback, useEffect, useState } from 'react';
import { useApi } from '../client';
import Loader from '../Loader';
import CopyButton from '../CopyButton';

// Admin > Discord bot: setup checklist, invite link, register slash commands, servers using the bot.
export default function DiscordAdmin() {
  const api = useApi();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [grant, setGrant] = useState({});

  const load = useCallback(
    () =>
      api('/api/admin/discord')
        .then(setData)
        .catch((e) => setError(e.message)),
    [api]
  );
  useEffect(() => {
    load();
  }, [load]);

  async function send(body) {
    setBusy(true);
    setError('');
    setMsg('');
    try {
      const d = await api('/api/admin/discord', { method: 'POST', body });
      setData(d);
      setMsg(d.message || 'Done');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (error && !data) return <p className="error">{error}</p>;
  if (!data) return <Loader label="Loading the bot" />;
  return (
    <div className="stack">
      <section className="card stack gap-s">
        <h2 className="section-title">Setup</h2>
        {Object.entries(data.env).map(([k, ok]) => (
          <p key={k} className="note small">
            {ok ? '✓' : '✗'} <code>{k}</code> {ok ? 'set' : 'missing in .env.local'}
          </p>
        ))}
        <div className="field">
          <span className="label">Interactions endpoint URL (Discord developer portal → General Information)</span>
          <span className="row gap-s">
            <code className="break">{data.interactionsUrl}</code>
            <CopyButton text={data.interactionsUrl} />
          </span>
        </div>
        {data.inviteUrl && (
          <div className="field">
            <span className="label">Invite link (also on candybook.fun/discord)</span>
            <span className="row gap-s">
              <code className="break">{data.inviteUrl}</code>
              <CopyButton text={data.inviteUrl} />
            </span>
          </div>
        )}
        <div className="row gap-s">
          <button type="button" className="btn primary" onClick={() => send({ action: 'register' })} disabled={busy || !data.configured}>
            Register slash commands
          </button>
        </div>
        <p className="note small">Register once after setting the env (and again if the commands change). {data.links} wallets linked so far.</p>
        {msg && <p className="ok-text">{msg}</p>}
        {error && <p className="error">{error}</p>}
      </section>
      <section className="card stack gap-s">
        <h2 className="section-title">Servers ({data.guilds.length})</h2>
        {!data.guilds.length ? (
          <p className="note">No servers yet.</p>
        ) : (
          <div className="market-table">
            {data.guilds.map((g) => (
              <div key={g.id} className="admin-row">
                <span className="grow">
                  <strong>{g.name || g.id}</strong>
                  <span className="note small block">
                    {g.removed ? 'bot removed · ' : ''}
                    {g.rules} rules · {g.members} members · {g.billing.state}
                    {g.billing.until ? ` until ${new Date(g.billing.until).toLocaleDateString()}` : ''}
                  </span>
                </span>
                <span className="row gap-s admin-actions">
                  <input className="input" style={{ width: 80 }} inputMode="numeric" placeholder="days" value={grant[g.id] ?? ''} onChange={(e) => setGrant({ ...grant, [g.id]: e.target.value.replace(/\D/g, '') })} aria-label="Free days" />
                  <button type="button" className="btn small-btn ghost" disabled={busy || !grant[g.id]} onClick={() => send({ action: 'grant', guildId: g.id, days: Number(grant[g.id]) })}>
                    Add days
                  </button>
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
