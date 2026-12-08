'use client';

import { useCallback, useEffect, useState } from 'react';
import { Modal, TxSteps, symbol, useApi, useConfirm, useMe, useTxFlow } from '../client';
import Loader from '../Loader';
import Img from '../Img';

// Opened from /setup in Discord: map collections (or tokens) to roles for this server, see billing, pay.

const STATE = {
  empty: 'No rules yet',
  free: 'Free: every rule uses Candybook collections',
  trial: 'Free trial',
  paid: 'Paid',
  lapsed: 'Payment due: outside-collection roles are paused',
};

function PayBox({ token, billing, onDone }) {
  const me = useMe();
  const [months, setMonths] = useState(1);
  const [open, setOpen] = useState(false);
  const flow = useTxFlow(me.wallet, { prepareUrl: '/api/discord/setup', prepareBody: { t: token, action: 'pay', months }, submitUrl: '/api/discord/submit' });
  return (
    <div className="stack gap-s">
      <div className="row gap-s wrap">
        <select className="input" value={months} onChange={(e) => setMonths(Number(e.target.value))} aria-label="Months">
          {billing.months.map((m) => (
            <option key={m} value={m}>
              {m} month{m === 1 ? '' : 's'} · ${(billing.usdMonth * m).toFixed(2)}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn primary"
          onClick={() => {
            setOpen(true);
            flow.prepare();
          }}
        >
          Pay in ${symbol}
        </button>
      </div>
      {open && (
        <Modal
          title="Pay for holder roles"
          onClose={
            flow.busy
              ? undefined
              : () => {
                  setOpen(false);
                  if (flow.stage === 'done') onDone();
                  flow.reset();
                }
          }
        >
          {flow.stage === 'idle' && !flow.error ? <Loader small label="Preparing" /> : null}
          <TxSteps
            flow={flow}
            actionLabel="Pay"
            doneText="Paid. Holder roles are on."
            onDone={() => {
              setOpen(false);
              flow.reset();
              onDone();
            }}
          />
        </Modal>
      )}
    </div>
  );
}

export default function DiscordSetup({ token }) {
  const me = useMe();
  const api = useApi();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [form, setForm] = useState({ kind: 'nft', address: '', min: '1', roleId: '' });
  const [confirm, confirmUi] = useConfirm();

  const load = useCallback(
    () =>
      api(`/api/discord/setup?t=${encodeURIComponent(token)}`)
        .then((d) => {
          setData(d);
          setError('');
        })
        .catch((e) => setError(e.message)),
    [api, token]
  );
  useEffect(() => {
    if (me.authenticated && me.wallet) load();
  }, [load, me.authenticated, me.wallet]);

  async function send(body, done) {
    setBusy(true);
    setError('');
    setMsg('');
    try {
      setData(await api('/api/discord/setup', { method: 'POST', body: { t: token, ...body } }));
      setMsg(done);
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (!me.ready) return <Loader page />;
  if (!me.authenticated) {
    return (
      <div className="card center signin-card gate-card">
        <span className="gate-icon" aria-hidden="true">
          🍬
        </span>
        <h2 className="section-title">Sign in to set up holder roles</h2>
        <p className="note">Your Candybook account manages this server&apos;s roles and any payments.</p>
        <button type="button" className="btn primary" onClick={me.login}>
          Sign in
        </button>
      </div>
    );
  }
  if (error && !data) return <p className="error">{error}</p>;
  if (!data) return <Loader page label="Loading your server" />;

  const b = data.billing;
  const assignable = data.roles.roles.filter((r) => r.assignable);
  return (
    <div className="stack">
      {confirmUi}
      <div className="card row gap-s discord-guild">
        {data.guild.icon ? <Img className="discord-icon" src={data.guild.icon} alt="" /> : <span className="discord-icon blank">{data.guild.name.slice(0, 1)}</span>}
        <div className="grow">
          <strong className="section-title">{data.guild.name}</strong>
          <p className="note small">
            {data.rules.length} {data.rules.length === 1 ? 'rule' : 'rules'} · {data.members} verified {data.members === 1 ? 'member' : 'members'}
          </p>
        </div>
      </div>

      {!data.roles.canManage && <p className="error">The Candybook bot needs the &quot;Manage Roles&quot; permission. Add it in Server Settings → Roles, then reload.</p>}

      <section className="card stack">
        <h2 className="section-title">Roles</h2>
        {!data.rules.length ? (
          <p className="note">No holder roles yet. Add the first one below.</p>
        ) : (
          <div className="market-table">
            {data.rules.map((r) => (
              <div key={r.id} className="admin-row">
                <span className="grow">
                  <strong>{r.roleName}</strong>
                  <span className="note small block">
                    hold {r.min} {r.kind === 'nft' ? 'from' : ''} {r.label}
                    {r.candybook ? ' · free' : ''}
                  </span>
                </span>
                <button
                  type="button"
                  className="btn small-btn ghost"
                  disabled={busy}
                  onClick={async () => {
                    if (await confirm({ title: 'Remove this rule?', text: `Members stop getting "${r.roleName}" for ${r.label}. The bot takes the role back from people it gave it to.`, ok: 'Remove', danger: true }))
                      send({ action: 'delete', id: r.id }, 'Rule removed');
                  }}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
        <form
          className="stack gap-s discord-add"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await send({ action: 'add', ...form }, 'Rule added. Verified members are being re-checked.')) setForm({ ...form, address: '' });
          }}
        >
          <h3 className="label">Add a rule</h3>
          <div className="raffle-tabs" role="tablist">
            {[
              ['nft', 'NFT collection'],
              ['token', 'Token balance'],
            ].map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={form.kind === k} className={`raffle-tab${form.kind === k ? ' on' : ''}`} onClick={() => setForm({ ...form, kind: k, min: '1' })}>
                {l}
              </button>
            ))}
          </div>
          <label className="field">
            <span className="label">{form.kind === 'nft' ? 'Collection address, or a Candybook collection link' : 'Token mint address'}</span>
            <input className="input mono" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value.trim() })} spellCheck={false} />
          </label>
          <div className="raffle-grid">
            <label className="field">
              <span className="label">{form.kind === 'nft' ? 'NFTs needed' : 'Tokens needed'}</span>
              <input className="input" inputMode="decimal" value={form.min} onChange={(e) => setForm({ ...form, min: e.target.value.replace(/[^0-9.]/g, '') })} />
            </label>
            <label className="field">
              <span className="label">Role to give</span>
              <select className="input" value={form.roleId} onChange={(e) => setForm({ ...form, roleId: e.target.value })}>
                <option value="">Pick a role</option>
                {data.roles.roles.map((r) => (
                  <option key={r.id} value={r.id} disabled={!r.assignable}>
                    {r.name}
                    {r.assignable ? '' : ' (above the bot)'}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {!assignable.length && <p className="note small">No roles the bot can give yet. Create a role in Discord and drag the Candybook role above it.</p>}
          <button type="submit" className="btn primary" disabled={busy || !form.address || !form.roleId}>
            {busy ? 'Saving…' : 'Add rule'}
          </button>
        </form>
        {msg && <p className="ok-text">{msg}</p>}
        {error && <p className="error">{error}</p>}
      </section>

      <section className="card stack gap-s">
        <h2 className="section-title">Plan</h2>
        <p>
          <strong>{STATE[b.state]}</strong>
          {b.until && (b.state === 'trial' || b.state === 'paid') ? ` until ${new Date(b.until).toLocaleDateString()}` : ''}
        </p>
        <p className="note small">
          Roles for collections launched on Candybook (and ${b.symbol} holder roles) are free. Other collections and tokens: {b.trialDays} days free, then ${b.usdMonth} a month in ${b.symbol}.
        </p>
        {(b.state === 'trial' || b.state === 'paid' || b.state === 'lapsed') && <PayBox token={token} billing={b} onDone={load} />}
      </section>

      <section className="card stack gap-s">
        <h2 className="section-title">Next</h2>
        <p className="note small">
          In Discord, run <code>/panel</code> in a channel to post the Verify button. Members can also run <code>/verify</code> any time.
        </p>
      </section>
    </div>
  );
}
