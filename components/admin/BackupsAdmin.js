'use client';

import { useCallback, useEffect, useState } from 'react';
import { useApi } from '../client';
import Loader from '../Loader';

const size = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const when = (at) => (at ? new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

// Admin > Backups: the daily encrypted database backup (kept in Bunny storage, last 14), "Back up now",
// whether downtime / error alerts are set up, and how to restore.
export default function BackupsAdmin() {
  const api = useApi();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      api('/api/admin/backups')
        .then(setData)
        .catch((e) => setError(e.message)),
    [api]
  );
  useEffect(() => {
    load();
  }, [load]);

  async function run() {
    setBusy(true);
    setError('');
    try {
      setData(await api('/api/admin/backups', { method: 'POST', body: { action: 'run' } }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (!data) return error ? <p className="error">{error}</p> : <Loader label="Loading backups" />;
  const last = data.last;
  return (
    <div className="stack">
      <div className="card stack tight">
        <h3 className="section-title">Database backups</h3>
        {!data.configured ? (
          <p className="note small">
            Off. Add <code>BACKUP_KEY</code> to .env.local (a long random password, kept somewhere safe too) and restart. Backups then run once a day, encrypted, into
            Bunny storage under <code>backups/</code>.
          </p>
        ) : (
          <p className="note small">Once a day, encrypted, into Bunny storage under backups/. The last 14 are kept.</p>
        )}
        {last && (
          <p className={last.ok ? 'small' : 'error'}>
            Last backup: {when(last.at)} · {last.ok ? `OK, ${size(last.size)} in ${last.seconds}s` : `failed: ${last.error}`}
          </p>
        )}
        {error && <p className="error">{error}</p>}
        <button type="button" className="btn primary fit" onClick={run} disabled={busy || !data.configured || data.running}>
          {busy || data.running ? 'Backing up…' : 'Back up now'}
        </button>
      </div>

      {data.list.length > 0 && (
        <div className="market-table card">
          {data.list.map((f) => (
            <div key={f.name} className="admin-row">
              <span className="small break">{f.name}</span>
              <span className="note small">
                {size(f.size)} · {when(f.at)}
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="card stack tight">
        <h3 className="section-title">Restoring a backup</h3>
        <p className="note small">Download the file from Bunny storage (backups/), put it in the site folder on the server, then:</p>
        <pre className="code">node scripts/backup-decrypt.mjs candybook-….sql.gz.enc{'\n'}mysql -u &lt;user&gt; -p &lt;database&gt; &lt; candybook-….sql</pre>
        <p className="note small">It needs the same BACKUP_KEY. Without that key a backup can&apos;t be opened, so keep a copy of it outside the server.</p>
      </div>

      <div className="card stack tight">
        <h3 className="section-title">Downtime and error alerts</h3>
        <p className="note small">
          {data.alerts
            ? 'On. Server errors, errors people hit in the browser, the database or Solana RPC going down (and coming back), and failed backups are sent to the team.'
            : 'Off. Add ALERT_DISCORD_WEBHOOK (a Discord channel webhook) and/or ALERT_EMAIL to .env.local to get server errors, downtime and failed backups.'}
        </p>
        <p className="note small">
          For &quot;the whole site is down&quot;, point an uptime monitor (e.g. UptimeRobot) at <code>/api/health</code>: it answers 200 while things work and 503 when the
          database is down.
        </p>
      </div>
    </div>
  );
}
