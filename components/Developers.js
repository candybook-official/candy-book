'use client';

import { useCallback, useEffect, useState } from 'react';
import { Modal, TxSteps, symbol, useApi, useMe, useTxFlow } from './client';
import Loader from './Loader';
import { DOCS_HREF } from './NavLinks';

// Developers: your API plan, API keys (made here, shown once) and usage; buy or extend Builder / Pro.

const fmt = (n) => Number(n).toLocaleString('en-US');
const day = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');

function PlanCard({ p, current, until, onBuy }) {
  const mine = current === p.id;
  return (
    <div className={`card stack plan-card${mine ? ' on' : ''}`}>
      <div className="row between">
        <h3 className="section-title">{p.name}</h3>
        {mine && <span className="pill-s">Your plan</span>}
      </div>
      <p className="plan-price">
        {p.usd ? (
          <>
            ${p.usd}
            <span className="note small"> / 30 days</span>
          </>
        ) : (
          'Free'
        )}
      </p>
      <ul className="plan-list">
        <li>{fmt(p.perMin)} requests a minute</li>
        <li>{fmt(p.perDay)} requests a day</li>
        <li>{p.trade ? 'Read + trading endpoints' : 'Read endpoints only'}</li>
        <li>Up to {p.keys} keys</li>
      </ul>
      {mine && until && <p className="note small">Active until {day(until)}</p>}
      {p.usd > 0 && (
        <button type="button" className={`btn ${mine ? 'ghost' : 'primary'}`} onClick={() => onBuy(p)}>
          {mine ? 'Add 30 days' : `Get ${p.name}`}
        </button>
      )}
    </div>
  );
}

function BuyPlan({ plan, onClose }) {
  const me = useMe();
  const flow = useTxFlow(me.wallet, { prepareUrl: '/api/developer/pay', submitUrl: '/api/developer/pay/submit', prepareBody: { plan: plan.id } });
  const done = flow.stage === 'done';
  return (
    <Modal title={`${plan.name} plan`} onClose={() => onClose(done)}>
      <div className="stack">
        {flow.stage === 'idle' && (
          <>
            <p>
              ${plan.usd} for 30 days, paid in ${symbol} at the live price. Half goes to the treasury, half is burned.
            </p>
            <button type="button" className="btn primary" disabled={flow.busy} onClick={() => flow.prepare()}>
              {flow.busy ? 'Preparing…' : 'Continue'}
            </button>
          </>
        )}
        <TxSteps flow={flow} actionLabel="Pay" doneText={`Done! Your ${plan.name} plan is active.`} onDone={() => onClose(true)} />
      </div>
    </Modal>
  );
}

export default function Developers() {
  const me = useMe();
  const api = useApi();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState(null); // a key just made: shown once
  const [copied, setCopied] = useState(false);
  const [revoke, setRevoke] = useState(null);
  const [buy, setBuy] = useState(null);

  const load = useCallback(() => {
    api('/api/developer')
      .then(setData)
      .catch((e) => setError(e.message));
  }, [api]);
  useEffect(() => {
    if (me.authenticated && me.wallet) load();
  }, [me.authenticated, me.wallet, load]);

  const base = typeof window === 'undefined' ? '' : window.location.origin;

  if (!me.ready) return <Loader page />;
  if (!me.authenticated) {
    return (
      <div className="card center signin-card">
        <p className="note">Sign in to get an API key. The free plan needs nothing else.</p>
        <button type="button" className="btn primary" onClick={me.login}>
          Sign in
        </button>
      </div>
    );
  }
  if (error && !data) return <p className="error">{error}</p>;
  if (!data) return <Loader page label="Loading your API account" />;

  async function create(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const k = await api('/api/developer', { method: 'POST', body: { action: 'create_key', name } });
      setFresh(k);
      setCopied(false);
      setName('');
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function doRevoke() {
    setBusy(true);
    try {
      await api('/api/developer', { method: 'POST', body: { action: 'revoke_key', id: revoke.id } });
      setRevoke(null);
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const todayTotal = data.keys.reduce((a, k) => a + k.today, 0);
  return (
    <div className="stack dev-page">
      <p className="lead">
        Build on the Candybook marketplace: collections, listings, offers, rarity, activity, pools, and (on paid plans) trading. Every call needs an API key.{' '}
        <a href={`${DOCS_HREF.replace(/\/$/, '')}/api`}>Read the API docs</a>.
      </p>

      <div className="plans">
        {data.plans.map((p) => (
          <PlanCard key={p.id} p={p} current={data.plan} until={data.planUntil} onBuy={setBuy} />
        ))}
      </div>

      <section className="card stack">
        <div className="row between wrap gap-s">
          <h2 className="section-title">API keys</h2>
          <span className="note small">
            Today: {fmt(todayTotal)} of {fmt(data.limits.perDay)} requests
          </span>
        </div>
        {fresh && (
          <div className="key-fresh stack tight">
            <strong>Your new key &quot;{fresh.name}&quot;. Copy it now: it won&apos;t be shown again.</strong>
            <div className="row gap-s">
              <code className="code grow mono">{fresh.key}</code>
              <button
                type="button"
                className="btn small-btn ghost"
                onClick={() => {
                  navigator.clipboard?.writeText(fresh.key).then(() => setCopied(true));
                }}
              >
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>
        )}
        {data.keys.length ? (
          <ul className="list">
            {data.keys.map((k) => (
              <li key={k.id}>
                <span>
                  <strong>{k.name}</strong> <span className="mono note small">{k.prefix}</span>
                  <span className="note small block">
                    Made {day(k.createdAt)} · {k.lastUsedAt ? `last used ${day(k.lastUsedAt)}` : 'not used yet'} · {fmt(k.today)} today
                    {k.banned ? ' · banned' : k.blockedUntil ? ` · blocked until ${new Date(k.blockedUntil).toLocaleTimeString()}` : ''}
                  </span>
                  {k.banned && k.banReason && <span className="error small block">{k.banReason}</span>}
                </span>
                <button type="button" className="link-btn danger-link" onClick={() => setRevoke(k)}>
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="note">No keys yet.</p>
        )}
        <form className="row wrap gap-s" onSubmit={create}>
          <input className="input grow" value={name} onChange={(e) => setName(e.target.value)} placeholder="Key name, e.g. My trading bot" maxLength={60} aria-label="Key name" />
          <button type="submit" className="btn primary" disabled={busy || data.keys.length >= data.limits.keys}>
            {busy ? 'Making…' : 'New key'}
          </button>
        </form>
        {data.keys.length >= data.limits.keys && <p className="note small">Your plan allows {data.limits.keys} keys. Revoke one to make another.</p>}
        {error && <p className="error">{error}</p>}
      </section>

      <section className="card stack">
        <h2 className="section-title">Try it</h2>
        <pre className="code">{`curl ${base}/api/v1/collections \\
  -H "x-api-key: ${fresh?.key ?? 'cb_live_…'}"`}</pre>
        <p className="note small">
          Building with AI? Give your assistant <a href={`${base}/llms.txt`}>{`${base}/llms.txt`}</a> (the whole API in one file) or <a href={`${base}/openapi.json`}>openapi.json</a>.
        </p>
        <p className="note small">
          Limits: {fmt(data.limits.perMin)} a minute and {fmt(data.limits.perDay)} a day on your plan. Going over returns 429 with a Retry-After header. Keeping on after that blocks the key for 15
          minutes, then 24 hours, then bans it.
        </p>
      </section>

      {revoke && (
        <Modal title={`Revoke "${revoke.name}"?`} onClose={() => !busy && setRevoke(null)}>
          <div className="stack">
            <p>Anything using this key stops working straight away. This can&apos;t be undone.</p>
            <div className="row gap-s">
              <button type="button" className="btn ghost grow" disabled={busy} onClick={() => setRevoke(null)}>
                Keep it
              </button>
              <button type="button" className="btn danger grow" disabled={busy} onClick={doRevoke}>
                {busy ? 'Revoking…' : 'Yes, revoke'}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {buy && (
        <BuyPlan
          plan={buy}
          onClose={(changed) => {
            setBuy(null);
            if (changed) load();
          }}
        />
      )}
    </div>
  );
}
