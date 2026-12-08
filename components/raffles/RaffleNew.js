'use client';

import { useEffect, useState } from 'react';
import { TxSteps, symbol, usd, useApi, useMe, useTxFlow } from '../client';
import Loader from '../Loader';
import Img from '../Img';

// Start a raffle: pick the prize (an NFT from your wallet, SOL or any token), set the tickets and how long it runs.
// The prize moves into the Candybook raffle wallet when you sign, and waits there until the draw.

const DURATIONS = [
  { h: 1, label: '1 hour' },
  { h: 6, label: '6 hours' },
  { h: 12, label: '12 hours' },
  { h: 24, label: '1 day' },
  { h: 48, label: '2 days' },
  { h: 72, label: '3 days' },
  { h: 168, label: '7 days' },
  { h: 336, label: '14 days' },
];

function NftPicker({ value, onPick }) {
  const api = useApi();
  const me = useMe();
  const [nfts, setNfts] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    if (!me.wallet) return;
    api('/api/my-nfts')
      .then((d) => setNfts(d.nfts))
      .catch((e) => setError(e.message));
  }, [api, me.wallet]);
  if (error) return <p className="error">{error}</p>;
  if (!nfts) return <Loader small label="Loading your NFTs" />;
  if (!nfts.length) return <p className="note">No NFTs from verified collections in this wallet.</p>;
  const shown = q ? nfts.filter((n) => `${n.name} ${n.collectionName}`.toLowerCase().includes(q.toLowerCase())) : nfts;
  return (
    <div className="stack gap-s">
      {nfts.length > 12 && <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your NFTs" aria-label="Search your NFTs" />}
      <div className="thumbs fill raffle-picker">
        {shown.slice(0, 120).map((n) => (
          <button key={n.id} type="button" className={`thumb pick${value?.id === n.id ? ' on' : ''}`} onClick={() => onPick(n)} title={n.collectionName}>
            {n.image ? <Img src={n.image} alt={n.name} loading="lazy" /> : <span className="thumb-blank">🍬</span>}
            <figcaption>{n.name}</figcaption>
          </button>
        ))}
      </div>
    </div>
  );
}

export default function RaffleNew() {
  const me = useMe();
  const [kind, setKind] = useState('nft');
  const [nft, setNft] = useState(null);
  const [amount, setAmount] = useState('');
  const [mint, setMint] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [ticketUsd, setTicketUsd] = useState('1');
  const [maxTickets, setMaxTickets] = useState('100');
  const [winners, setWinners] = useState('1');
  const [maxPerWallet, setMaxPerWallet] = useState('');
  const [minTickets, setMinTickets] = useState('');
  const [hours, setHours] = useState(24);
  const [gate, setGate] = useState('');
  const [more, setMore] = useState(false);

  const body = {
    action: 'create',
    prize: kind === 'nft' ? { kind, asset: nft?.id ?? '' } : kind === 'sol' ? { kind, amount } : { kind, mint: mint.trim(), amount },
    title,
    description,
    ticketUsd,
    maxTickets,
    winners: kind === 'nft' ? 1 : winners,
    maxPerWallet: maxPerWallet || null,
    minTickets: minTickets || null,
    durationHours: hours,
    gate: gate.trim() || null,
  };
  const flow = useTxFlow(me.wallet, { prepareUrl: '/api/raffles/prepare', prepareBody: body, submitUrl: '/api/raffles/submit' });

  if (!me.ready) return <Loader page />;
  if (!me.authenticated) {
    return (
      <div className="card center signin-card gate-card">
        <span className="gate-icon" aria-hidden="true">
          🎟️
        </span>
        <h2 className="section-title">Sign in to start a raffle</h2>
        <p className="note">Put up an NFT, SOL or tokens, sell tickets and let a provably fair draw pick the winners.</p>
        <button type="button" className="btn primary" onClick={me.login}>
          Sign in
        </button>
      </div>
    );
  }

  const gross = Number(ticketUsd || 0) * Number(maxTickets || 0);
  const ready = kind === 'nft' ? Boolean(nft) : Number(amount) > 0 && (kind === 'sol' || mint.trim().length >= 32);

  if (flow.stage !== 'idle') {
    return (
      <div className="card stack raffle-form">
        <h2 className="section-title">{flow.stage === 'done' ? 'Your raffle is live' : 'Start the raffle'}</h2>
        <TxSteps
          flow={flow}
          actionLabel="Start raffle"
          doneText="The prize is in the raffle wallet and tickets are on sale. Share the link!"
          onDone={() => {
            window.location.href = flow.result?.raffleId ? `/raffles/${flow.result.raffleId}` : '/raffles?tab=mine';
          }}
        />
      </div>
    );
  }

  return (
    <form
      className="card stack raffle-form"
      onSubmit={(e) => {
        e.preventDefault();
        flow.prepare();
      }}
    >
      <section className="stack gap-s">
        <h2 className="section-title">1. The prize</h2>
        <div className="raffle-tabs" role="tablist">
          {[
            ['nft', 'NFT'],
            ['sol', 'SOL'],
            ['token', 'Token'],
          ].map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={kind === k} className={`raffle-tab${kind === k ? ' on' : ''}`} onClick={() => setKind(k)}>
              {l}
            </button>
          ))}
        </div>
        {kind === 'nft' && (
          <>
            <p className="note small">Pick an NFT from your wallet. Candybook collections and other verified collections both work.</p>
            <NftPicker value={nft} onPick={setNft} />
          </>
        )}
        {kind === 'sol' && (
          <label className="field">
            <span className="label">SOL to give away (shared equally between the winners)</span>
            <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="1.5" />
          </label>
        )}
        {kind === 'token' && (
          <>
            <label className="field">
              <span className="label">Token mint address</span>
              <input className="input mono" value={mint} onChange={(e) => setMint(e.target.value.trim())} placeholder="Token address" spellCheck={false} />
            </label>
            <label className="field">
              <span className="label">Amount to give away (shared equally between the winners)</span>
              <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="1000000" />
            </label>
          </>
        )}
        {kind !== 'nft' && (
          <label className="field">
            <span className="label">Winners</span>
            <select className="input" value={winners} onChange={(e) => setWinners(e.target.value)}>
              {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        )}
      </section>

      <section className="stack gap-s">
        <h2 className="section-title">2. Tickets</h2>
        <div className="raffle-grid">
          <label className="field">
            <span className="label">Ticket price (USD)</span>
            <input className="input" inputMode="decimal" value={ticketUsd} onChange={(e) => setTicketUsd(e.target.value.replace(/[^0-9.]/g, ''))} />
          </label>
          <label className="field">
            <span className="label">Total tickets</span>
            <input className="input" inputMode="numeric" value={maxTickets} onChange={(e) => setMaxTickets(e.target.value.replace(/\D/g, ''))} />
          </label>
          <label className="field">
            <span className="label">Runs for</span>
            <select className="input" value={hours} onChange={(e) => setHours(Number(e.target.value))}>
              {DURATIONS.map((d) => (
                <option key={d.h} value={d.h}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="note small">
          Buyers pay in ${symbol} at the live price. If every ticket sells you collect {usd(gross)} worth of ${symbol} after the draw. The raffle ends early if it sells out.
        </p>
      </section>

      <section className="stack gap-s">
        <button type="button" className="link-btn" onClick={() => setMore((v) => !v)} aria-expanded={more}>
          {more ? '− Fewer options' : '+ More options: title, limits, minimum, holders only'}
        </button>
        {more && (
          <div className="stack gap-s">
            <label className="field">
              <span className="label">Title (optional)</span>
              <input className="input" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={nft ? `Win ${nft.name}` : 'Win …'} />
            </label>
            <label className="field">
              <span className="label">Description (optional)</span>
              <textarea className="input area" maxLength={1000} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
            </label>
            <div className="raffle-grid">
              <label className="field">
                <span className="label">Max tickets per wallet</span>
                <input className="input" inputMode="numeric" value={maxPerWallet} onChange={(e) => setMaxPerWallet(e.target.value.replace(/\D/g, ''))} placeholder="No limit" />
              </label>
              <label className="field">
                <span className="label">Minimum to draw</span>
                <input className="input" inputMode="numeric" value={minTickets} onChange={(e) => setMinTickets(e.target.value.replace(/\D/g, ''))} placeholder="None" />
              </label>
            </div>
            <p className="note small">With a minimum, if fewer tickets sell by the end every buyer gets a full refund and you take the prize back.</p>
            <label className="field">
              <span className="label">Holders only (optional)</span>
              <input className="input mono" value={gate} onChange={(e) => setGate(e.target.value)} placeholder="Collection address or Candybook collection link" spellCheck={false} />
            </label>
          </div>
        )}
      </section>

      {flow.error && <p className="error">{flow.error}</p>}
      <button type="submit" className="btn primary" disabled={!ready || flow.busy}>
        {flow.busy ? 'Checking…' : 'Review raffle'}
      </button>
      <p className="note small center-text">
        The prize waits in the Candybook raffle wallet until the draw. You can cancel and take it back while no tickets are sold.
      </p>
    </form>
  );
}
