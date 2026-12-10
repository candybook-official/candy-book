'use client';

import { useCallback, useEffect, useState } from 'react';
import { Modal, TxSteps, clusterName, short, solscanAccount, symbol, usd, useApi, useConfirm, useMe, useTxFlow } from '../client';
import Loader from '../Loader';
import { LoadError } from '../ErrorScreen';
import Img from '../Img';
import { Countdown } from './Countdown';

// One raffle: prize, countdown, buy tickets, entrants, winners, claims and the fairness proof.

const PHASE_TEXT = {
  live: 'Live',
  drawing: 'Drawing winners…',
  drawn: 'Winners drawn',
  refund: 'Minimum not reached: refunds open',
  unsold: 'Ended with no tickets sold',
  cancelled: 'Cancelled',
  pending: 'Starting…',
  failed: 'Not started',
};

/** Recomputes the winners in the browser from the revealed seed and block hash (same steps as the server). */
async function verify(f, r) {
  const enc = new TextEncoder();
  const hex = async (s) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)))).map((b) => b.toString(16).padStart(2, '0')).join('');
  if ((await hex(f.seed)) !== f.seedHash) return { ok: false, text: "The revealed seed doesn't match the hash published at the start." };
  const owner = (t) => r.ranges.find((x) => t >= x.from && t <= x.to)?.wallet ?? null;
  const want = Math.min(r.winnersList.length || r.winners, new Set(r.ranges.map((x) => x.wallet)).size);
  const seen = new Set();
  const picked = [];
  for (let i = 0; picked.length < want && i < 100000; i++) {
    const h = await hex(`${f.seed}:${f.blockhash}:${r.id}:${i}`);
    const ticket = Number(BigInt(`0x${h}`) % BigInt(r.sold)) + 1;
    const w = owner(ticket);
    if (!w || seen.has(w)) continue;
    seen.add(w);
    picked.push({ wallet: w, ticket });
  }
  const same = picked.length === r.winnersList.length && picked.every((p, i) => p.wallet === r.winnersList[i].wallet && p.ticket === r.winnersList[i].ticket);
  return same
    ? { ok: true, text: `Verified: the seed matches its hash and recomputing gives the same ${picked.length === 1 ? 'winner' : `${picked.length} winners`}.` }
    : { ok: false, text: "Recomputing gave different winners. Please tell us." };
}

function Action({ raffle, action, label, doneText, onDone, note }) {
  const me = useMe();
  const flow = useTxFlow(me.wallet, { prepareUrl: '/api/raffles/prepare', prepareBody: { action, raffleId: raffle.id }, submitUrl: '/api/raffles/submit' });
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="btn primary grow"
        onClick={() => {
          setOpen(true);
          flow.prepare();
        }}
      >
        {label}
      </button>
      {note && <p className="note small">{note}</p>}
      {open && (
        <Modal
          title={label}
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
            actionLabel={label}
            doneText={doneText}
            onDone={() => {
              setOpen(false);
              flow.reset();
              onDone();
            }}
          />
        </Modal>
      )}
    </>
  );
}

function BuyBox({ r, onDone }) {
  const me = useMe();
  const [n, setN] = useState(1);
  const [open, setOpen] = useState(false);
  const left = r.maxTickets - r.sold;
  const cap = Math.max(1, Math.min(left, 500, r.maxPerWallet != null ? r.maxPerWallet - (r.me?.tickets ?? 0) : Infinity));
  const flow = useTxFlow(me.wallet, { prepareUrl: '/api/raffles/prepare', prepareBody: { action: 'buy', raffleId: r.id, count: n }, submitUrl: '/api/raffles/submit' });
  if (!me.authenticated) {
    return (
      <button type="button" className="btn primary" onClick={me.login}>
        Sign in to buy tickets
      </button>
    );
  }
  if (r.me?.isCreator) return <p className="note">This is your raffle, so you can&apos;t enter it.</p>;
  if (r.maxPerWallet != null && (r.me?.tickets ?? 0) >= r.maxPerWallet) return <p className="note">You hold the most tickets one wallet can ({r.maxPerWallet}).</p>;
  const set = (v) => setN(Math.max(1, Math.min(cap, Math.round(Number(v) || 1))));
  return (
    <div className="stack gap-s">
      <div className="raffle-qty">
        <button type="button" className="btn ghost" onClick={() => set(n - 1)} disabled={n <= 1} aria-label="One less">
          −
        </button>
        <input className="input" inputMode="numeric" value={n} onChange={(e) => set(e.target.value.replace(/\D/g, ''))} aria-label="Tickets" />
        <button type="button" className="btn ghost" onClick={() => set(n + 1)} disabled={n >= cap} aria-label="One more">
          +
        </button>
        <button type="button" className="btn ghost small" onClick={() => set(cap)} disabled={n >= cap}>
          Max
        </button>
      </div>
      <button
        type="button"
        className="btn primary"
        onClick={() => {
          setOpen(true);
          flow.prepare();
        }}
      >
        Buy {n} {n === 1 ? 'ticket' : 'tickets'} · {usd(r.ticketUsd * n)}
      </button>
      <p className="note small">Paid in ${symbol} at the live price, plus the usual Candybook fee (lower for holders).</p>
      {open && (
        <Modal
          title="Buy tickets"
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
            actionLabel="Buy tickets"
            doneText="You're in! Good luck."
            onDone={() => {
              setOpen(false);
              flow.reset();
              setN(1);
              onDone();
            }}
          />
        </Modal>
      )}
    </div>
  );
}

function CopyLink() {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn ghost small"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(window.location.href);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          // clipboard blocked: nothing to do
        }
      }}
    >
      {done ? 'Copied ✓' : 'Copy link'}
    </button>
  );
}

export default function RaffleView({ id }) {
  const api = useApi();
  const me = useMe();
  const [r, setR] = useState(null);
  const [error, setError] = useState('');
  const [proof, setProof] = useState(null);
  const [confirm, confirmUi] = useConfirm();
  const [cancelFlow, setCancelFlow] = useState(false);
  const [pageUrl, setPageUrl] = useState('');
  useEffect(() => setPageUrl(window.location.href), []);

  const load = useCallback(() => {
    const req = me.authenticated ? api(`/api/raffles/${id}`) : fetch(`/api/raffles/${id}`, { cache: 'no-store' }).then(async (res) => {
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Raffle not found');
      return d;
    });
    return req.then(setR).catch((e) => setError(e.message));
  }, [api, id, me.authenticated]);

  // Public data right away; again with the viewer's own part once they're signed in.
  useEffect(() => {
    load();
  }, [load, me.wallet]);

  // While the draw is running, check every few seconds.
  useEffect(() => {
    const sending = r?.phase === 'drawn' && r.winnersList.some((w) => !w.claimed);
    if (r?.phase !== 'drawing' && r?.phase !== 'pending' && !sending) return undefined;
    const t = setInterval(load, 6000);
    return () => clearInterval(t);
  }, [r?.phase, r?.winnersList, load]);

  if (error) return <LoadError error={error} what="raffle" home="/raffles" />;
  if (!r) return <Loader page />;

  const pct = r.maxTickets ? Math.min(100, (r.sold / r.maxTickets) * 100) : 0;
  const odds = r.me?.tickets && r.sold ? Math.min(100, (r.me.tickets / r.sold) * 100 * r.winners) : 0;

  return (
    <div className="stack raffle-page">
      {confirmUi}
      <div className="col-grid raffle-grid-main">
        <div className="stack">
          <div className="raffle-hero card">
            <div className="raffle-hero-img">
              {r.image ? <Img src={r.image} alt={r.prize} /> : <span aria-hidden="true">{r.prizeKind === 'sol' ? '◎' : '🎟️'}</span>}
            </div>
          </div>
          {r.description && (
            <section className="card stack gap-s">
              <h2 className="section-title">About</h2>
              <p className="desc">{r.description}</p>
            </section>
          )}
          <section className="card stack gap-s">
            <h2 className="section-title">Entrants ({r.entrants.length})</h2>
            {!r.entrants.length ? (
              <p className="note">No tickets sold yet.</p>
            ) : (
              <div className="raffle-entrants">
                {r.entrants.map((e) => (
                  <div key={e.wallet} className={`raffle-entrant${e.wallet === me.wallet ? ' me' : ''}`}>
                    <a href={solscanAccount(e.wallet)} target="_blank" rel="noopener noreferrer" className="mono">
                      {short(e.wallet)}
                    </a>
                    <span>
                      {e.tickets.toLocaleString()} {e.tickets === 1 ? 'ticket' : 'tickets'} · {((e.tickets / r.sold) * 100).toFixed(1)}%
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
          <section className="card stack gap-s">
            <h2 className="section-title">Provably fair</h2>
            <p className="note small">
              When this raffle started we locked in a secret random seed and published only its fingerprint (SHA-256). At the draw the seed is mixed with the hash of a
              Solana block made after the raffle ended, which nobody can predict or choose. Ticket = SHA-256(seed:blockhash:raffle:i) mod tickets sold + 1, for i = 0, 1, 2… skipping
              wallets that already won. After the draw the seed is shown here so anyone can check.
            </p>
            <div className="kv-list">
              <div>
                <span className="note small">Seed fingerprint</span>
                <span className="mono break">{r.fairness.seedHash}</span>
              </div>
              {r.fairness.seed && (
                <div>
                  <span className="note small">Seed (revealed)</span>
                  <span className="mono break">{r.fairness.seed}</span>
                </div>
              )}
              {r.fairness.blockhash && (
                <div>
                  <span className="note small">Block {r.fairness.slot?.toLocaleString()} hash</span>
                  <span className="mono break">{r.fairness.blockhash}</span>
                </div>
              )}
            </div>
            {r.fairness.seed && (
              <div className="row gap-s wrap">
                <button type="button" className="btn ghost" onClick={async () => setProof(await verify(r.fairness, r))}>
                  Verify the draw
                </button>
                {proof && <span className={proof.ok ? 'ok-text' : 'error'}>{proof.text}</span>}
              </div>
            )}
          </section>
        </div>

        <aside className="card stack raffle-side">
          <div className="raffle-side-img">{r.image ? <Img src={r.image} alt={r.prize} /> : <span aria-hidden="true">{r.prizeKind === 'sol' ? '◎' : '🎟️'}</span>}</div>
          <div className="row between wrap gap-s">
            <span className={`status-chip ${r.phase === 'live' ? 'live' : 'upcoming'}`}>{PHASE_TEXT[r.phase] ?? r.phase}</span>
            {r.gated && <span className="pill-s">Holders of {r.gateName} only</span>}
          </div>
          <h1 className="page-title flush raffle-name">{r.title}</h1>
          <p className="raffle-prize-big">{r.prize}</p>
          {r.prizeKind !== 'nft' && r.winners > 1 && <p className="note small">Shared equally between {r.winners} winners.</p>}
          <div className="raffle-meta big">
            <span>
              <span className="note small block">Ticket</span>
              <strong>{usd(r.ticketUsd)}</strong>
            </span>
            <span>
              <span className="note small block">Sold</span>
              <strong>
                {r.sold.toLocaleString()} / {r.maxTickets.toLocaleString()}
              </strong>
            </span>
            <span>
              <span className="note small block">{r.phase === 'live' ? 'Ends in' : 'Ended'}</span>
              <strong>{r.phase === 'live' ? <Countdown to={r.endsAt} onEnd={load} /> : new Date(r.endsAt).toLocaleDateString()}</strong>
            </span>
          </div>
          <div className="bar">
            <span style={{ width: `${pct}%` }} />
          </div>
          <p className="note small">
            {r.winners} {r.winners === 1 ? 'winner' : 'winners'}
            {r.minTickets ? ` · draws only if ${r.minTickets} tickets sell` : ''}
            {r.maxPerWallet ? ` · up to ${r.maxPerWallet} per wallet` : ''} · by{' '}
            <a href={solscanAccount(r.creator)} target="_blank" rel="noopener noreferrer">
              {short(r.creator)}
            </a>
          </p>
          {r.me?.tickets > 0 && (
            <p className="raffle-mine">
              You hold {r.me.tickets} {r.me.tickets === 1 ? 'ticket' : 'tickets'}
              {r.phase === 'live' ? ` · about ${odds.toFixed(odds < 1 ? 2 : 1)}% chance right now` : ''}
            </p>
          )}

          {r.phase === 'live' && <BuyBox r={r} onDone={load} />}
          {r.phase === 'drawing' && <p className="note">Tickets are closed. The winners are being drawn — this takes a minute.</p>}

          {r.winnersList.length > 0 && (
            <div className="stack gap-s">
              <h2 className="section-title">Winners</h2>
              {r.winnersList.map((w) => (
                <div key={w.place} className={`raffle-winner${w.wallet === me.wallet ? ' me' : ''}`}>
                  <span className="raffle-place">#{w.place}</span>
                  <a className="mono" href={solscanAccount(w.wallet)} target="_blank" rel="noopener noreferrer">
                    {short(w.wallet)}
                  </a>
                  <span className="note small">ticket {w.ticket}</span>
                  <span className="grow right">
                    {r.prizeKind === 'nft' ? '' : `${w.prize} `}
                    {w.claimed ? '✓ sent' : 'sending…'}
                  </span>
                </div>
              ))}
            </div>
          )}

          {r.me?.won?.length > 0 && (
            <div className="raffle-won stack gap-s">
              <strong>🎉 You won!</strong>
              <span className="note">{r.me.won.every((w) => w.claimed) ? 'Your prize is in your wallet.' : 'Your prize is on its way to your wallet. It arrives automatically in a minute or two.'}</span>
            </div>
          )}
          {r.me?.canRefund && <Action raffle={r} action="refund" label="Get my refund" doneText="Refunded: everything you paid is back in your wallet." onDone={load} note="This raffle didn't reach its minimum, so you get back everything you paid, fee included." />}
          {r.me?.refunded && <p className="ok-text">Refunded.</p>}
          {r.me?.canProceeds && <Action raffle={r} action="proceeds" label="Collect ticket money" doneText={`The ticket money is in your wallet in $${symbol}.`} onDone={load} />}
          {r.me?.isCreator && r.me?.proceedsDone && <p className="ok-text">Ticket money collected.</p>}
          {r.me?.canReclaim && <Action raffle={r} action="reclaim" label="Take back the prize" doneText="The prize is back in your wallet." onDone={load} />}
          {r.me?.isCreator && r.me?.reclaimed && <p className="ok-text">Prize returned to you.</p>}
          {r.me?.canCancel && !cancelFlow && (
            <button
              type="button"
              className="btn ghost danger-text"
              onClick={async () => {
                if (await confirm({ title: 'Cancel this raffle?', text: 'Nobody has a ticket yet, so you can cancel and take the prize back now.', ok: 'Cancel raffle', cancel: 'Keep it', danger: true })) setCancelFlow(true);
              }}
            >
              Cancel raffle
            </button>
          )}
          {cancelFlow && <Action raffle={r} action="reclaim" label="Cancel & take back the prize" doneText="Cancelled. The prize is back in your wallet." onDone={load} />}

          <div className="row gap-s wrap raffle-share">
            <CopyLink />
            <a
              className="btn ghost small"
              href={`https://x.com/intent/tweet?text=${encodeURIComponent(`🎟️ ${r.title} — tickets ${usd(r.ticketUsd)} on Candybook`)}&url=${encodeURIComponent(pageUrl)}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Share on X
            </a>
          </div>
          {r.fairness.blockhash && (
            <a className="link small" href={`https://solscan.io/block/${r.fairness.slot}${clusterName === 'mainnet' ? '' : '?cluster=devnet'}`} target="_blank" rel="noopener noreferrer">
              See the draw block on Solscan
            </a>
          )}
        </aside>
      </div>
    </div>
  );
}
