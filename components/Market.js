'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, TxSteps, WalletCancelled, short, solscanAccount, solscanTx, symbol, useApi, useMe, useSigner, useTxFlow, usd } from './client';
import Pager from './Pager';
import Loader from './Loader';
import Img from './Img';
import { celebrate } from './celebrate';
import { AuctionBox, AuctionStrip, MyAuctions } from './Auctions';

// The Candybook marketplace: listings, offers and sales, on collection pages, NFT pages and the wallet.

const MARKET = { prepareUrl: '/api/market/prepare', submitUrl: '/api/market/submit' };
const POOL = { prepareUrl: '/api/pool/prepare', submitUrl: '/api/pool/submit' };
const MINT = { prepareUrl: '/api/mint/prepare', submitUrl: '/api/mint/submit' };

function PriceField({ value, onChange, label, note }) {
  return (
    <label className="field">
      <span className="label">{label}</span>
      <div className="price-input">
        <span aria-hidden="true">$</span>
        <input className="input" inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="0.00" autoFocus />
      </div>
      {note && <span className="note small">{note}</span>}
    </label>
  );
}

/** Pick one of your NFTs from a collection (in your wallet, or listed by you) to sell into a collection offer. */
function NftPicker({ c, picked, onPick, traits = null }) {
  const api = useApi();
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    Promise.all([api(`/api/my-nfts?collection=${c.collectionAddress}`), api('/api/market/mine')])
      .then(([w, m]) => {
        const listed = m.listings.filter((l) => l.slug === c.slug).map((l) => ({ id: l.asset, name: l.name, image: l.image, listed: true }));
        // A trait offer: only NFTs with those traits (listed ones are checked when you accept).
        const fits = (n) => !traits || Object.entries(traits).every(([t, vs]) => (n.attributes ?? []).some((a) => a.trait_type === t && vs.includes(String(a.value))));
        setList([...w.nfts.filter(fits).map((n) => ({ id: n.id, name: n.name, image: n.image })), ...listed]);
      })
      .catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, c.collectionAddress, c.slug]);
  if (error) return <p className="error">{error}</p>;
  if (!list) return <Loader small label="Loading your NFTs" />;
  if (!list.length) return <p className="note">{traits ? "You don't hold an NFT with these traits." : "You don't hold any NFTs from this collection."}</p>;
  return (
    <div className="thumbs pick-grid">
      {list.map((n) => (
        <button key={n.id} type="button" className={`thumb${picked === n.id ? ' on' : ''}`} onClick={() => onPick(n.id)} aria-pressed={picked === n.id}>
          {n.image ? <Img src={n.image} alt={n.name} loading="lazy" /> : <span className="thumb-blank">🍬</span>}
          <figcaption>
            {n.name}
            {n.listed ? ' · listed' : ''}
          </figcaption>
        </button>
      ))}
    </div>
  );
}

/** "Background: Gold or Pink" chips for a trait offer. */
export function TraitChips({ traits }) {
  if (!traits) return null;
  return (
    <span className="trait-chips">
      {Object.entries(traits).map(([t, vs]) => (
        <span key={t} className="pill-s trait-chip">
          {t}: {vs.join(' or ')}
        </span>
      ))}
    </span>
  );
}

/** Optional traits for a collection offer: pick values from a list; values of one type are "any of". */
function TraitPick({ traits, picked, onChange }) {
  const add = (raw) => {
    const at = raw.indexOf('\u0000');
    if (at < 0) return;
    const t = raw.slice(0, at);
    const v = raw.slice(at + 1);
    const cur = picked[t] ?? [];
    if (cur.includes(v) || (!picked[t] && Object.keys(picked).length >= 5)) return;
    onChange({ ...picked, [t]: [...cur, v] });
  };
  const drop = (t, v) => {
    const left = (picked[t] ?? []).filter((x) => x !== v);
    const next = { ...picked };
    if (left.length) next[t] = left;
    else delete next[t];
    onChange(next);
  };
  return (
    <div className="field">
      <span className="label">Only NFTs with these traits (optional)</span>
      <select className="input" value="" onChange={(e) => add(e.target.value)} aria-label="Add a trait">
        <option value="">Any NFT in the collection</option>
        {traits.map((g) => (
          <optgroup key={g.trait} label={g.trait}>
            {g.values.map((v) => (
              <option key={v.value} value={`${g.trait}\u0000${v.value}`} disabled={(picked[g.trait] ?? []).includes(v.value)}>
                {v.value} ({v.total})
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {Object.keys(picked).length > 0 && (
        <span className="trait-chips">
          {Object.entries(picked).flatMap(([t, vs]) =>
            vs.map((v) => (
              <button key={`${t}:${v}`} type="button" className="pill-s trait-chip on" onClick={() => drop(t, v)} aria-label={`Remove ${t}: ${v}`}>
                {t}: {v} ✕
              </button>
            ))
          )}
        </span>
      )}
      <span className="note small">
        {Object.keys(picked).length ? 'Holders can accept only with an NFT that has these (two values of one trait: either one).' : 'Leave it empty for any NFT in the collection.'}
      </span>
    </div>
  );
}

const HOURS = [
  [1, '1 hour'],
  [6, '6 hours'],
  [12, '12 hours'],
  [24, '1 day'],
  [72, '3 days'],
  [168, '7 days'],
];

/**
 * One marketplace transaction in a popup. `job`: { title, body, actionLabel, doneText, ask?, pick?, prepareUrl?, submitUrl? }.
 * `ask` asks for a USD price first ({ label, note, initial, cta }); `pick` asks which NFT to sell ({ c }).
 */
export function MarketModal({ job, onClose }) {
  const me = useMe();
  const flow = useTxFlow(me.wallet, { prepareUrl: job.prepareUrl ?? MARKET.prepareUrl, submitUrl: job.submitUrl ?? MARKET.submitUrl });
  const [price, setPrice] = useState(job.ask?.initial != null ? String(job.ask.initial) : '');
  const [asset, setAsset] = useState(null);
  const [days, setDays] = useState(7);
  const [qty, setQty] = useState('1');
  const [qtyOver, setQtyOver] = useState(false);
  const [hours, setHours] = useState(24);
  const [traits, setTraits] = useState({});
  const started = useRef(false);
  const needsInput = Boolean(job.ask || job.pick);
  useEffect(() => {
    if (needsInput || started.current || !me.wallet) return;
    started.current = true;
    flow.prepare(job.body);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.wallet]);
  const done = flow.stage === 'done';
  const close = () => onClose(done);

  let body;
  if (flow.stage === 'idle' && flow.busy) body = <Loader small label="Getting the transaction ready" />;
  else if (flow.stage === 'idle' && needsInput) {
    const ready = job.pick ? Boolean(asset) : Number(price) > 0 && (!job.ask?.quantity || Number(qty) >= 1);
    body = (
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready)
            flow.prepare({
              ...job.body,
              ...(job.ask ? { usd: price } : {}),
              ...(job.pick ? { asset } : {}),
              ...(job.ask?.offer ? { days, quantity: job.ask.quantity ? Number(qty) || 1 : 1 } : {}),
              ...(job.ask?.auction ? { hours } : {}),
              ...(job.ask?.traits && Object.keys(traits).length ? { traits } : {}),
            });
        }}
      >
        {job.ask && <PriceField value={price} onChange={setPrice} label={job.ask.label} note={job.ask.note} />}
        {job.ask?.traits?.length > 0 && <TraitPick traits={job.ask.traits} picked={traits} onChange={setTraits} />}
        {job.ask?.auction && (
          <div className="field">
            <span className="label">Auction length</span>
            <div className="hour-grid" role="radiogroup" aria-label="Auction length">
              {HOURS.map(([h, label]) => (
                <button key={h} type="button" role="radio" aria-checked={hours === h} className={`btn small-btn ${hours === h ? 'primary' : 'ghost'}`} onClick={() => setHours(h)}>
                  {label}
                </button>
              ))}
            </div>
            <span className="note small">A bid in the last 5 minutes adds 5 more, so nobody can snipe it.</span>
          </div>
        )}
        {job.ask?.quantity && (
          <label className="field">
            <span className="label">How many NFTs</span>
            <input
              className="input"
              inputMode="numeric"
              value={qty}
              onChange={(e) => {
                const raw = e.target.value.replace(/[^0-9]/g, '').slice(0, 7);
                const most = Number(job.ask.quantity) || 1_000_000;
                setQtyOver(Number(raw) > most);
                setQty(raw && Number(raw) > most ? String(most) : raw);
              }}
            />
            {qtyOver && <span className="note small">That&apos;s as many as this collection has.</span>}
            {Object.keys(traits).length > 0 && <span className="note small">If fewer NFTs have these traits, we&apos;ll tell you before anything is signed.</span>}
            <span className="note small">Each holder who accepts sells you one, until you have this many. We lock the offer {Number(qty) > 1 ? `× ${Number(qty)}` : ''} plus the fee.</span>
          </label>
        )}
        {job.ask?.offer && (
          <div className="field">
            <span className="label">Offer ends after</span>
            <div className="row gap-xs" role="radiogroup" aria-label="Offer ends after">
              {[1, 7, 30].map((d) => (
                <button key={d} type="button" role="radio" aria-checked={days === d} className={`btn small-btn grow ${days === d ? 'primary' : 'ghost'}`} onClick={() => setDays(d)}>
                  {d === 1 ? '1 day' : `${d} days`}
                </button>
              ))}
            </div>
            <span className="note small">Whatever isn&apos;t accepted by then comes back to your wallet automatically.</span>
          </div>
        )}
        {job.pick && <NftPicker c={job.pick.c} traits={job.pick.traits} picked={asset} onPick={setAsset} />}
        {flow.error && <p className="error">{flow.error}</p>}
        <div className="row">
          <button type="button" className="btn ghost grow" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="btn primary grow" disabled={!ready}>
            {job.ask?.cta ?? 'Continue'}
          </button>
        </div>
      </form>
    );
  } else if (flow.stage === 'idle' && !flow.error) body = <Loader small label="Getting the transaction ready" />;
  else body = <TxSteps flow={flow} actionLabel={job.actionLabel} doneText={job.doneText} onDone={() => onClose(true)} />;

  return (
    <Modal title={job.title} onClose={close}>
      {body}
      {flow.stage === 'idle' && flow.error && !needsInput && (
        <button type="button" className="btn ghost" onClick={close}>
          Close
        </button>
      )}
    </Modal>
  );
}

const CHUNK = 25; // transactions prepared (and approved in the wallet) at once; bigger runs go in groups of this
const SENDING = 25; // signed transactions sent at the same time (all of a group, so none go stale waiting)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The job as one or more parts: [{ prepareUrl, submitUrl, count (null: one prepare), body(n, done) }]. */
const jobParts = (job) =>
  job.parts ?? [{ prepareUrl: job.prepareUrl ?? MARKET.prepareUrl, submitUrl: job.submitUrl ?? MARKET.submitUrl, count: null, body: () => job.body }];

/**
 * Several transactions in one go (sweeps, mints, buy floor, the cart, bulk list). Any number: they're
 * prepared in groups of 25 just before you approve them (so none go stale). Each group is approved
 * with one wallet prompt, then sent straight away. A job can have several parts (buy floor: listings,
 * then the pool, then the mint).
 */
export function BatchModal({ job, onClose }) {
  const me = useMe();
  const api = useApi();
  const sign = useSigner(me.wallet);
  const parts = useRef(jobParts(job)).current;
  const total = parts.every((p) => p.count != null) ? parts.reduce((n, p) => n + p.count, 0) : null;
  const [items, setItems] = useState([]); // [{ id, summary, submitUrl }]
  const [topUp, setTopUp] = useState(null);
  const [lateTopUp, setLateTopUp] = useState(null);
  const [error, setError] = useState('');
  const [notes, setNotes] = useState([]);
  const [state, setState] = useState({}); // id -> 'signing' | 'sending' | 'done' | 'skipped' | error text
  const [running, setRunning] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [finished, setFinished] = useState(false);
  const listRef = useRef(null);

  // Busy moments (rate limits): wait and try again a few times.
  const call = useCallback(
    async (url, body) => {
      for (let tries = 0; ; tries++) {
        try {
          return await api(url, { method: 'POST', body });
        } catch (e) {
          if (tries >= 4 || !/too many/i.test(e.message || '')) throw e;
          setWaiting(true);
          await sleep(15_000);
          setWaiting(false);
        }
      }
    },
    [api]
  );
  const prepareChunk = useCallback((part, n, done) => call(part.prepareUrl, part.body(n, done)), [call]);


  const set = (id, v) => setState((s) => ({ ...s, [id]: v }));
  const okCount = Object.values(state).filter((v) => v === 'done').length;
  useEffect(() => {
    // Keep the one being worked on in view.
    const el = listRef.current?.querySelector('[data-active="1"]');
    el?.scrollIntoView({ block: 'nearest' });
  }, [state]);

  async function run() {
    setRunning(true);
    const got = []; // NFTs bought or minted, for the celebration at the end
    let stop = false;
    const note = (m) => setNotes((n) => (n.includes(m) ? n : [...n, m]));
    for (let pi = 0; pi < parts.length && !stop; pi++) {
      const part = parts[pi];
      let done = 0; // got ready so far
      let offset = 0; // asked for so far (a fixed list, like the cart, goes through in order)
      for (;;) {
        const want = part.count == null ? null : Math.min(CHUNK, part.count - (part.fixed ? offset : done));
        if (want !== null && want <= 0) break;
        // Each group is prepared right before it's signed, so its transactions are fresh.
        const firstOfAll = pi === 0 && offset === 0;
        let chunk;
        try {
          chunk = await prepareChunk(part, want, offset);
        } catch (e) {
          if (firstOfAll && parts.length === 1) {
            setError(e.message);
            stop = true;
            break;
          }
          note(e.message);
          if (part.fixed) {
            offset += want;
            continue;
          }
          break;
        }
        if (chunk.needTopUp) {
          if (firstOfAll && !got.length) setTopUp(chunk.needTopUp);
          else setLateTopUp(chunk.needTopUp);
          stop = true;
          break;
        }
        setItems((list) => [...list, ...chunk.batch.map((t) => ({ ...t, submitUrl: part.submitUrl }))]);
        chunk.skipped?.forEach(note);
        // One wallet approval for the whole group, then send them (a few at a time) before they go stale.
        let signed = null;
        if (chunk.batch.length) {
          for (const t of chunk.batch) set(t.id, 'signing');
          try {
            signed = await sign.many(chunk.batch.map((t) => t.transaction));
          } catch (e) {
            // Stopped in the wallet (or it failed): nothing in this group was signed, so hand back what it
            // held (the NFTs, listings or curve steps) for other buyers straight away, and stop.
            for (const t of chunk.batch) set(t.id, 'skipped');
            if (!(e instanceof WalletCancelled)) note(e.message || "Your wallet couldn't sign");
            api('/api/holds/release', { method: 'POST', body: { ids: chunk.batch.map((t) => t.id) } }).catch(() => undefined);
            stop = true;
          }
        }
        if (signed) {
          const queue = chunk.batch.map((t, i) => [t, signed[i]]);
          const send = async () => {
            for (let next = queue.shift(); next; next = queue.shift()) {
              const [t, tx] = next;
              try {
                set(t.id, 'sending');
                const r = await call(part.submitUrl, { id: t.id, signed: tx });
                if (r?.nft) got.push(r.nft);
                set(t.id, 'done');
              } catch (e) {
                set(t.id, e.message || 'Failed');
              }
            }
          };
          await Promise.all(Array.from({ length: Math.min(SENDING, queue.length) }, send));
        }
        if (stop || part.count == null) break;
        done += chunk.batch.length;
        offset += want;
        if (part.fixed) continue;
        // Nothing more to get (sold out, a limit, the phase ended): go on to the next part.
        if (!chunk.batch.length || chunk.skipped?.some((m) => /limit|sold out|ended|paused/i.test(m))) break;
      }
    }
    setRunning(false);
    setFinished(true);
    if (got.length) celebrate(got);
  }

  const label = (v) => (v === 'signing' ? 'Approve in your wallet…' : v === 'sending' ? 'Sending…' : v === 'done' ? 'Done ✓' : v === 'skipped' ? 'Skipped' : v);
  const count = total ?? items.length;
  const later = total != null && items.length > 0 && total > items.length && !running && !finished ? total - items.length : 0;
  return (
    <Modal title={job.title} onClose={() => !running && onClose(okCount > 0)}>
      {error ? (
        <div className="stack">
          <p className="error">{error}</p>
          <button type="button" className="btn ghost" onClick={() => onClose(false)}>
            Close
          </button>
        </div>
      ) : topUp ? (
        <div className="stack">
          <p>You need about {usd(topUp.cents / 100)} more ${symbol} for these.</p>
          <div className="row">
            <button type="button" className="btn ghost grow" onClick={() => onClose(false)}>
              Close
            </button>
            <a className="btn primary grow" href="/wallet">
              Top up in your wallet
            </a>
          </div>
        </div>
      ) : (
        <div className="stack">
          {(running || finished) && total != null && (
            <div className="stack tight">
              <div className="bar wide">
                <span style={{ width: `${Math.min(100, (Object.keys(state).length / Math.max(1, total)) * 100)}%` }} />
              </div>
              <p className="note small">
                {okCount.toLocaleString('en-US')} done of {total.toLocaleString('en-US')}
                {waiting ? ' · busy, waiting a moment…' : ''}
              </p>
            </div>
          )}
          {running && !items.length && <Loader small label="Getting the transactions ready" />}
          {items.length > 0 && (
            <ul className="list batch-list" ref={listRef}>
              {items.map((t, i) => (
                <li key={t.id} data-active={['signing', 'sending'].includes(state[t.id]) ? '1' : undefined}>
                  <span className="small">
                    <strong>{i + 1}.</strong> {t.summary}
                  </span>
                  {state[t.id] && <span className={`pill-s batch-state ${state[t.id] === 'done' ? 'ok' : ['signing', 'sending'].includes(state[t.id]) ? '' : 'bad'}`}>{label(state[t.id])}</span>}
                </li>
              ))}
            </ul>
          )}
          {later > 0 && <p className="note small">And {later.toLocaleString('en-US')} more, in groups of {CHUNK} as you go.</p>}
          {notes.length > 0 && <p className="note small">Left out: {notes.join(' · ')}</p>}
          {lateTopUp && (
            <p className="warn">
              You ran out of ${symbol} (about {usd(lateTopUp.cents / 100)} more is needed for the next batch). <a href="/wallet">Top up</a> and run it again for the rest.
            </p>
          )}
          {finished ? (
            <>
              <p className="note">{okCount ? `${job.doneText} (${okCount} of ${count})` : 'Nothing went through.'}</p>
              <button type="button" className="btn primary" onClick={() => onClose(okCount > 0)}>
                Done
              </button>
            </>
          ) : (
            <>
              <p className="note small">{count > 1 ? `Your wallet asks you to approve them together, up to ${CHUNK} in one prompt. They're sent as soon as you approve.` : "Your wallet asks you to approve it. It's sent as soon as you approve."}</p>
              <div className="row">
                <button type="button" className="btn ghost grow" disabled={running} onClick={() => onClose(false)}>
                  Cancel
                </button>
                <button type="button" className="btn primary grow" disabled={running} onClick={run}>
                  {running ? 'Working…' : `${job.actionLabel} ${count.toLocaleString('en-US')}`}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

/** List several NFTs at once: pick up to 10, one price for all (or each its own), then approve them in turn. */
export function BulkListModal({ nfts, royaltyPct, onClose }) {
  const [picked, setPicked] = useState([]);
  const [all, setAll] = useState('');
  const [each, setEach] = useState({});
  const [job, setJob] = useState(null);
  if (job) return <BatchModal job={job} onClose={onClose} />;
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= 10 ? p : [...p, id]));
  const priceOf = (id) => each[id] || all;
  const ready = picked.length > 0 && picked.every((id) => Number(priceOf(id)) > 0);
  return (
    <Modal title="List several NFTs" onClose={() => onClose(false)} wide>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) setJob(jobs.bulkList(picked.map((id) => ({ asset: id, usd: priceOf(id) }))));
        }}
      >
        <p className="note small">Pick up to 10. Buyers pay in ${symbol} at the live price.{royaltyPct ? ` ${royaltyPct}% of each sale goes to the creator.` : ''}</p>
        <div className="thumbs pick-grid">
          {nfts.map((n) => {
            const on = picked.includes(n.id);
            return (
              <div key={n.id} className="thumb-actions">
                <button type="button" className={`thumb${on ? ' on' : ''}`} aria-pressed={on} onClick={() => toggle(n.id)}>
                  {n.image ? <Img src={n.image} alt={n.name} loading="lazy" /> : <span className="thumb-blank">🍬</span>}
                  <figcaption>{n.name}</figcaption>
                </button>
                {on && (
                  <input className="input small-input" inputMode="decimal" value={each[n.id] ?? ''} placeholder={all ? `$${all}` : '$ price'} onChange={(e) => setEach((m) => ({ ...m, [n.id]: e.target.value.replace(/[^0-9.]/g, '') }))} aria-label={`Price for ${n.name}`} />
                )}
              </div>
            );
          })}
        </div>
        <PriceField value={all} onChange={setAll} label={`Price for all ${picked.length || ''} in USD`} note="Set a different price under any NFT to override it." />
        <div className="row">
          <button type="button" className="btn ghost grow" onClick={() => onClose(false)}>
            Cancel
          </button>
          <button type="submit" className="btn primary grow" disabled={!ready}>
            {picked.length ? `List ${picked.length}` : 'Pick NFTs'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** New price for one of your listings: no signature needed, the NFT is already with the market. */
function PriceEdit({ listing, onClose }) {
  const api = useApi();
  const [price, setPrice] = useState(String(listing.usd));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <Modal title={`New price for ${listing.name || 'your NFT'}`} onClose={() => onClose(false)}>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          try {
            await api('/api/market/price', { method: 'POST', body: { listingId: listing.id, usd: price } });
            onClose(true);
          } catch (err) {
            setError(err.message);
            setBusy(false);
          }
        }}
      >
        <PriceField value={price} onChange={setPrice} label="Price in USD" note={`Paid in $${symbol} at the live price when it sells.`} />
        {error && <p className="error">{error}</p>}
        <div className="row">
          <button type="button" className="btn ghost grow" onClick={() => onClose(false)}>
            Cancel
          </button>
          <button type="submit" className="btn primary grow" disabled={busy || !(Number(price) > 0)}>
            {busy ? 'Saving…' : 'Save price'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ── jobs ──
export const jobs = {
  list: (n, royaltyPct) => ({
    title: `List ${n.name || 'your NFT'}`,
    body: { action: 'list', asset: n.id ?? n.asset },
    ask: { label: 'Price in USD', note: `Buyers pay this in $${symbol} at the live price.${royaltyPct ? ` ${royaltyPct}% goes to the creator as royalty.` : ''}`, cta: 'Continue' },
    actionLabel: 'List',
    doneText: "Listed! It's on the marketplace now.",
  }),
  delist: (l) => ({ title: `Cancel listing`, body: { action: 'delist', listingId: l.id }, actionLabel: 'Cancel listing', doneText: "Listing cancelled. It's back in your wallet." }),
  buy: (l) => ({ title: `Buy ${l.name || 'this NFT'}`, body: { action: 'buy', listingId: l.id }, actionLabel: 'Buy', doneText: "Bought! It's in your wallet." }),
  offerNft: (asset, name) => ({
    title: `Make an offer on ${name || 'this NFT'}`,
    body: { action: 'offer', asset },
    ask: { label: 'Your offer in USD', note: `We lock this much $${symbol} (plus the fee) until the owner accepts, you cancel, or the offer ends.`, cta: 'Continue', offer: true },
    actionLabel: 'Make offer',
    doneText: 'Offer made! You can cancel it any time.',
  }),
  offerCollection: (c, traits = null) => ({
    title: `Offer on ${c.name}`,
    body: { action: 'offer', collectionId: c.id },
    // quantity: the most it can ask for (the collection's size; unknown for some third-party ones)
    // traits: the collection's traits, to make it a trait offer (Candybook collections only)
    ask: { label: 'Your offer per NFT in USD', note: `Any holder can accept with an NFT from ${c.name}.`, cta: 'Continue', offer: true, quantity: Number(c.supply) > 0 ? Number(c.supply) : 1_000_000, traits: traits?.length ? traits : null },
    actionLabel: 'Make offer',
    doneText: 'Offer made! You can cancel it any time.',
  }),
  cancelOffer: (o) => ({ title: 'Cancel your offer', body: { action: 'cancel_offer', offerId: o.id }, actionLabel: 'Cancel offer', doneText: 'Offer cancelled. The tokens are back in your wallet.' }),
  sweep: (c, o) => ({
    title: `Sweep ${c.name}`,
    batch: true,
    parts: [{ ...MARKET, count: o.count, body: (n) => ({ action: 'sweep', collectionId: c.id, count: n, maxUsd: o.maxUsd, sort: o.sort, traits: o.traits }) }],
    actionLabel: 'Buy',
    doneText: 'Swept! The NFTs are in your wallet.',
  }),
  poolSweep: (c, o) => ({
    title: `Sweep the ${c.name} pool`,
    batch: true,
    parts: [{ ...POOL, count: o.count, body: (n) => ({ action: 'sweep', collectionId: c.id, count: n, sort: o.sort, traits: o.traits }) }],
    actionLabel: 'Buy',
    doneText: 'Swept! The NFTs are in your wallet.',
  }),
  mintSweep: (c, o) => ({
    title: `Sweep the ${c.name} mint`,
    batch: true,
    parts: [{ ...MINT, count: o.count, body: (n) => ({ collectionId: c.id, phase: o.phase, ref: o.ref || undefined, sweep: { count: n, sort: o.sort, traits: o.traits } }) }],
    actionLabel: 'Mint',
    doneText: "Minted! They're in your wallet.",
  }),
  mintMany: (c, o) => ({
    title: `Mint ${o.count.toLocaleString('en-US')} from ${c.name}`,
    batch: true,
    parts: [{ ...MINT, count: o.count, body: (n) => ({ collectionId: c.id, phase: o.phase, ref: o.ref || undefined, random: { count: n } }) }],
    actionLabel: 'Mint',
    doneText: "Minted! They're in your wallet.",
  }),
  /** The cart: the listings you picked. */
  buySet: (listings) => ({
    title: `Buy ${listings.length} NFT${listings.length === 1 ? '' : 's'}`,
    batch: true,
    parts: [{ ...MARKET, count: listings.length, fixed: true, body: (n, from) => ({ action: 'buy_set', listingIds: listings.slice(from, from + n).map((l) => l.id) }) }],
    actionLabel: 'Buy',
    doneText: "Bought! They're in your wallet.",
  }),
  /** Buy floor: the cheapest `plan.count`, from holder listings, then the pool, then the mint. */
  floor: (c, plan, ref) => ({
    title: `Buy ${plan.count.toLocaleString('en-US')} at the floor`,
    batch: true,
    parts: [
      plan.listings > 0 && { ...MARKET, count: plan.listings, body: (n) => ({ action: 'sweep', collectionId: c.id, count: n, sort: 'price' }) },
      plan.pool > 0 && { ...POOL, count: plan.pool, body: (n) => ({ action: 'sweep', collectionId: c.id, count: n, sort: 'old' }) },
      plan.mint > 0 && { ...MINT, count: plan.mint, body: (n) => ({ collectionId: c.id, phase: plan.phase, ref: ref || undefined, random: { count: n } }) },
    ].filter(Boolean),
    actionLabel: 'Buy',
    doneText: "Bought! They're in your wallet.",
  }),
  bulkList: (items) => ({
    title: `List ${items.length} NFTs`,
    batch: true,
    parts: [{ ...MARKET, count: items.length, fixed: true, body: (n, from) => ({ action: 'bulk_list', items: items.slice(from, from + n) }) }],
    actionLabel: 'List',
    doneText: "Listed! They're on the marketplace now.",
  }),
  accept: (o, asset) => ({ title: 'Accept this offer', body: { action: 'accept', offerId: o.id, asset }, actionLabel: 'Accept', doneText: 'Sold! The payment is in your wallet.' }),
  acceptPick: (o, c) => ({ title: 'Accept this offer', body: { action: 'accept', offerId: o.id }, pick: { c, traits: o.traits ?? null }, ask: null, actionLabel: 'Accept', doneText: 'Sold! The payment is in your wallet.' }),
  auction: (n, royaltyPct) => ({
    title: `Auction ${n.name || 'your NFT'}`,
    body: { action: 'auction', asset: n.id ?? n.asset },
    ask: {
      label: 'Starting price in USD',
      note: `Bids are paid in $${symbol}. The highest bid when it ends wins.${royaltyPct ? ` ${royaltyPct}% goes to the creator as royalty.` : ''} You pay 0.01 SOL toward finishing it (back if you cancel).`,
      cta: 'Continue',
      auction: true,
    },
    actionLabel: 'Start auction',
    doneText: 'Your auction is live!',
  }),
  bid: (a, name) => ({
    title: `Bid on ${name || 'this NFT'}`,
    body: { action: 'bid', auctionId: a.id },
    ask: {
      label: 'Your bid in USD',
      initial: a.minNextUsd.toFixed(2),
      note: `At least ${usd(a.minNextUsd)}. We lock it in $${symbol} (plus the fee). If you're outbid it comes back to your wallet automatically.`,
      cta: 'Continue',
    },
    actionLabel: 'Place bid',
    doneText: "Bid placed! We'll tell you if someone outbids you.",
  }),
  cancelAuction: (a) => ({ title: 'Cancel your auction', body: { action: 'cancel_auction', auctionId: a.id }, actionLabel: 'Cancel auction', doneText: "Auction cancelled. It's back in your wallet." }),
  poolBuy: (c, asset, name) => ({ title: `Buy ${name || 'NFT'} from the pool`, body: { collectionId: c, action: 'buy', asset }, prepareUrl: '/api/pool/prepare', submitUrl: '/api/pool/submit', actionLabel: 'Buy', doneText: "Bought! It's in your wallet." }),
  poolSell: (c, asset, name) => ({ title: `Sell ${name || 'NFT'} to the pool`, body: { collectionId: c, action: 'sell', asset }, prepareUrl: '/api/pool/prepare', submitUrl: '/api/pool/submit', actionLabel: 'Sell', doneText: 'Sold! The payout is in your wallet.' }),
};

function OfferRow({ o, children }) {
  return (
    <li>
      <span>
        <strong>
          {o.tokens} ${symbol}
        </strong>{' '}
        <span className="note small">≈ {usd(o.usdNow)}</span>
        {o.quantity > 1 && <span className="pill-s offer-qty">{o.left} of {o.quantity} left</span>}
        <TraitChips traits={o.traits} />
        <span className="note small block">
          by{' '}
          <a className="mono" href={solscanAccount(o.wallet)} target="_blank" rel="noopener noreferrer">
            {o.mine ? 'you' : short(o.wallet)}
          </a>
          {o.expiresAt ? ` · ${endsIn(o.expiresAt)}` : ''}
        </span>
      </span>
      <span className="row gap-s">{children}</span>
    </li>
  );
}

/** "ends in 3d" / "ends in 5h" / "ended". */
export function endsIn(at) {
  const ms = new Date(at).getTime() - Date.now();
  if (!Number.isFinite(ms)) return '';
  if (ms <= 0) return 'ended, refund on the way';
  const h = ms / 3_600_000;
  if (h < 1) return `ends in ${Math.max(1, Math.round(ms / 60_000))}m`;
  if (h < 48) return `ends in ${Math.round(h)}h`;
  return `ends in ${Math.round(h / 24)}d`;
}

export function when(at) {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** 30 days of marketplace volume (bars) and floor (line). */
function MarketChart({ slug, version }) {
  const [days, setDays] = useState(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/c/${encodeURIComponent(slug)}/market/history`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => live && !d.error && setDays(d.days))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [slug, version]);
  if (!days) return null;
  const hasData = days.some((d) => d.volumeUsd > 0 || d.floorUsd != null);
  if (!hasData) return null;
  const W = 720;
  const H = 220;
  const pad = { l: 8, r: 8, t: 16, b: 28 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const maxVol = Math.max(...days.map((d) => d.volumeUsd), 1);
  const floors = days.map((d) => d.floorUsd).filter((v) => v != null);
  const maxFloor = Math.max(...floors, 1) * 1.15;
  const bw = iw / days.length;
  const x = (i) => pad.l + i * bw + bw / 2;
  const yF = (v) => pad.t + ih - (v / maxFloor) * ih;
  // Floor line: connect the days that have a floor.
  let path = '';
  days.forEach((d, i) => {
    if (d.floorUsd == null) return;
    path += `${path ? 'L' : 'M'}${x(i).toFixed(1)} ${yF(d.floorUsd).toFixed(1)} `;
  });
  const last = [...days].reverse().find((d) => d.floorUsd != null);
  const total = days.reduce((n, d) => n + d.volumeUsd, 0);
  return (
    <div className="card stack market-chart">
      <div className="row between wrap gap-s">
        <h3 className="section-title">Floor &amp; volume</h3>
        <span className="row gap-s note small">
          <span className="legend vol">Volume (30d {usd(total)})</span>
          <span className="legend floor">Floor{last ? ` (${usd(last.floorUsd)})` : ''}</span>
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="chart-svg" role="img" aria-label="Marketplace volume and floor over the last 30 days">
        {days.map((d, i) => {
          const h = (d.volumeUsd / maxVol) * ih;
          return (
            <rect key={d.day} x={pad.l + i * bw + bw * 0.15} y={pad.t + ih - h} width={bw * 0.7} height={Math.max(h, d.volumeUsd ? 2 : 0)} rx="3" className="bar-vol">
              <title>{`${d.day}: ${usd(d.volumeUsd)} volume, ${d.sales} sale${d.sales === 1 ? '' : 's'}${d.floorUsd != null ? `, floor ${usd(d.floorUsd)}` : ''}`}</title>
            </rect>
          );
        })}
        {path && <path d={path} className="line-floor" fill="none" />}
        {days.map((d, i) =>
          d.floorUsd != null ? (
            <circle key={`f${d.day}`} cx={x(i)} cy={yF(d.floorUsd)} r="4" className="dot-floor">
              <title>{`${d.day}: floor ${usd(d.floorUsd)}`}</title>
            </circle>
          ) : null
        )}
        {[0, 7, 14, 21, 29].map((i) => (
          <text key={i} x={x(i)} y={H - 8} textAnchor="middle" className="chart-label">
            {days[i].day.slice(5)}
          </text>
        ))}
      </svg>
    </div>
  );
}

/** Toggles one trait value in a { type: [values] } filter. */
export function toggleTrait(p, t, v) {
  const cur = p[t] ?? [];
  const next = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v];
  const out = { ...p, [t]: next };
  if (!next.length) delete out[t];
  return out;
}

const traitCount = (picked) => Object.values(picked ?? {}).reduce((n, v) => n + v.length, 0);
const valueCount = (v) => v.count ?? v.listed ?? 0;

/**
 * The trait filter dialog, laid out like the collection's Traits block: trait tabs (Background, Face,
 * Hat…) and a card per value with how many match. Tap cards to pick them; values of one trait are
 * "any of", different traits must all match. Applies on "Show results".
 * `traits` is [{ trait, values: [{ value, count | listed }] }].
 */
export function FilterModal({ traits, picked, onApply, onClose }) {
  const [draft, setDraft] = useState(picked ?? {});
  const [tab, setTab] = useState(() => Math.max(0, traits.findIndex((t) => picked?.[t.trait]?.length)));
  const n = traitCount(draft);
  const t = traits[tab] ?? traits[0];
  const top = Math.max(1, ...(t?.values ?? []).map(valueCount));
  return (
    <Modal title="Filter by traits" onClose={onClose}>
      <div className="stack filter-dialog">
        <div className="row wrap gap-s filter-tabs">
          {traits.map((x, i) => {
            const on = draft[x.trait]?.length ?? 0;
            return (
              <button key={x.trait} type="button" className={`preset tab ${i === tab ? 'on' : ''}`} onClick={() => setTab(i)}>
                {x.trait}
                {on ? <span className="tab-count">{on}</span> : null}
              </button>
            );
          })}
        </div>
        {t && (
          <ul className="trait-grid filter-values">
            {[...t.values]
              .sort((x, y) => valueCount(y) - valueCount(x))
              .map((v) => {
                const sel = draft[t.trait]?.includes(v.value);
                const c = valueCount(v);
                return (
                  <li key={v.value}>
                    <button type="button" aria-pressed={sel} className={`trait-pick${sel ? ' on' : ''}`} disabled={!c && !sel} onClick={() => setDraft((d) => toggleTrait(d, t.trait, v.value))}>
                      <span className="row between gap-s">
                        <span className="trait-value">{v.value}</span>
                        <span className="trait-check" aria-hidden="true">
                          {sel ? '✓' : ''}
                        </span>
                      </span>
                      <span className="bar" aria-hidden="true">
                        <span style={{ width: `${Math.max(3, Math.min(100, (c / top) * 100))}%` }} />
                      </span>
                      <span className="note small">
                        {c.toLocaleString()} NFT{c === 1 ? '' : 's'}
                      </span>
                    </button>
                  </li>
                );
              })}
          </ul>
        )}
        <div className="row">
          <button type="button" className="btn ghost grow" disabled={!n} onClick={() => setDraft({})}>
            Clear all
          </button>
          <button
            type="button"
            className="btn primary grow"
            onClick={() => {
              onApply(draft);
              onClose();
            }}
          >
            {n ? `Show results · ${n}` : 'Show all'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** The "Filter" button (opens FilterModal) and the active filters as removable chips under it. */
export function FilterButton({ traits, picked, onChange }) {
  const [open, setOpen] = useState(false);
  if (!traits?.length) return null;
  const n = traitCount(picked);
  return (
    <>
      <button type="button" className={`btn small-btn ${n ? 'primary' : 'ghost'}`} onClick={() => setOpen(true)} aria-haspopup="dialog">
        <svg className="icon-filter" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
          <path d="M3 5h18l-7 8v6l-4-2v-4L3 5z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
        </svg>
        Filter{n ? ` · ${n}` : ''}
      </button>
      {open && <FilterModal traits={traits} picked={picked} onApply={onChange} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Active trait filters as chips (tap to remove), with Clear all. */
export function ActiveFilters({ picked, onChange }) {
  const list = Object.entries(picked ?? {}).flatMap(([t, vs]) => vs.map((v) => [t, v]));
  if (!list.length) return null;
  return (
    <div className="row wrap gap-xs active-filters">
      {list.map(([t, v]) => (
        <button key={`${t}:${v}`} type="button" className="trait-chip on" onClick={() => onChange(toggleTrait(picked, t, v))} aria-label={`Remove ${t}: ${v}`}>
          <span className="note small">{t}:</span> {v} ✕
        </button>
      ))}
      <button type="button" className="link-btn small" onClick={() => onChange({})}>
        Clear all
      </button>
    </div>
  );
}

/**
 * The sweep dialog: buy several at once from the holders' listings (source 'listings') or from the
 * pool ('pool'), or mint several where buyers pick ('mint'), as many as match. Pick traits first, then the order and
 * how many; it shows what would be bought and the total before anything is signed. `traits` is [{ trait, values: [{ value, listed | count }] }].
 */
export function SweepModal({ c, source, traits, initial, phase, refCode, onClose, onStart }) {
  const api = useApi();
  const pool = source === 'pool';
  const mint = source === 'mint';
  const noCap = pool || mint;
  const [picked, setPicked] = useState(initial ?? {});
  const [sort, setSort] = useState(pool ? 'new' : mint ? 'random' : 'price');
  const [count, setCount] = useState(3);
  const [maxUsd, setMaxUsd] = useState('');
  const [open, setOpen] = useState(null);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const opts = { count, sort, traits: picked, ...(noCap ? {} : { maxUsd: maxUsd ? Number(maxUsd) : null }), ...(mint ? { phase } : {}) };
  const key = JSON.stringify(opts);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      api('/api/market/sweep-preview', { method: 'POST', body: { source, collectionId: c.id, ...JSON.parse(key) } })
        .then((d) => live && (setPreview(d), setError('')))
        .catch((e) => live && setError(e.message));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [api, c.id, source, key]);
  const toggle = (t, v) => setPicked((p) => toggleTrait(p, t, v));
  const chosen = Object.values(picked).reduce((n, v) => n + v.length, 0);
  // As many as match right now (the count can't go past that).
  const max = preview ? Math.max(1, Math.min(1_000_000, preview.matches)) : null;
  const [over, setOver] = useState(false); // asked for more than there are: the box shows the most
  useEffect(() => {
    if (max != null && count > max) {
      setCount(max);
      setOver(true);
    }
  }, [max, count]);
  const orders = mint
    ? [
        ['random', 'Random'],
        ['rarity', 'Rarest first'],
        ['idx', 'In order (#1, #2…)'],
      ]
    : pool
      ? [
          ['new', 'Newest in the pool'],
          ['old', 'Oldest in the pool'],
          ['rarity', 'Rarest first'],
        ]
      : [
          ['price', 'Cheapest first'],
          ['rarity', 'Rarest first'],
          ['new', 'Newest listed'],
        ];
  return (
    <Modal title={mint ? 'Sweep the mint' : pool ? 'Sweep the pool' : "Sweep holders' listings"} onClose={onClose}>
      <div className="stack sweep-dialog">
        {traits?.length > 0 && (
          <div className="stack tight">
            <div className="row between">
              <span className="label">Traits</span>
              {chosen > 0 && (
                <button type="button" className="link-btn small" onClick={() => setPicked({})}>
                  Any traits
                </button>
              )}
            </div>
            <div className="row wrap gap-xs">
              {traits.map((t) => {
                const n = picked[t.trait]?.length ?? 0;
                return (
                  <button key={t.trait} type="button" className={`btn small-btn ${open === t.trait || n ? 'primary' : 'ghost'}`} aria-expanded={open === t.trait} onClick={() => setOpen(open === t.trait ? null : t.trait)}>
                    {t.trait}
                    {n ? ` · ${n}` : ''}
                  </button>
                );
              })}
            </div>
            {open && (
              <div className="row wrap gap-xs trait-values">
                {traits
                  .find((t) => t.trait === open)
                  ?.values.map((v) => {
                    const on = picked[open]?.includes(v.value);
                    const n = v.count ?? v.listed ?? 0;
                    return (
                      <button key={v.value} type="button" aria-pressed={on} className={`trait-chip${on ? ' on' : ''}`} disabled={!n && !on} onClick={() => toggle(open, v.value)}>
                        {v.value} <span className="note small">{n}</span>
                      </button>
                    );
                  })}
              </div>
            )}
          </div>
        )}
        <label className="stack tight">
          <span className="label">Which first</span>
          <select className="input" value={sort} onChange={(e) => setSort(e.target.value)}>
            {orders.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <div className={noCap ? 'stack tight' : 'sweep-two'}>
          <div className="stack tight" role="group" aria-label="How many">
            <span className="label">How many</span>
            <div className="row gap-xs">
              <button type="button" className="btn ghost small-btn" disabled={count <= 1} onClick={() => (setOver(false), setCount((n) => Math.max(1, n - 1)))} aria-label="Fewer">
                −
              </button>
              <input className="input sweep-n" inputMode="numeric" value={count} onChange={(e) => {
                const n = Math.max(1, Number(e.target.value.replace(/[^0-9]/g, '').slice(0, 7)) || 1);
                setOver(n > (max ?? 1_000_000));
                setCount(Math.min(max ?? 1_000_000, n));
              }} aria-label="How many" />
              <button type="button" className="btn ghost small-btn" disabled={max != null && count >= max} onClick={() => (setOver(false), setCount((n) => Math.min(max ?? 1_000_000, n + 1)))} aria-label="More">
                +
              </button>
            </div>
            {over && max != null && count >= max && <span className="note small">That&apos;s the most there are right now.</span>}
          </div>
          {!noCap && (
            <label className="stack tight">
              <span className="label">Max price each (optional)</span>
              <input className="input" inputMode="decimal" placeholder="Any price" value={maxUsd} onChange={(e) => setMaxUsd(e.target.value.replace(/[^0-9.]/g, '').slice(0, 10))} />
            </label>
          )}
        </div>
        {error ? (
          <p className="error">{error}</p>
        ) : preview ? (
          <p className="note">
            {preview.count ? (
              <>
                {preview.matches.toLocaleString()} match · {mint ? 'mints' : 'buys'} <strong>{preview.count}</strong> for about <strong>{usd(preview.totalUsd)}</strong> plus the fee
                {pool || (mint && c.pricing === 'curve') ? ' (the curve price steps up with each one)' : ''}.
              </>
            ) : (
              'Nothing matches those choices right now.'
            )}
          </p>
        ) : (
          <p className="note small">Checking…</p>
        )}
        <div className="row">
          <button type="button" className="btn ghost grow" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn primary grow"
            disabled={!preview?.count}
            onClick={() => {
              const o = { ...opts, count: preview.count };
              onStart(mint ? jobs.mintSweep(c, { ...o, phase: preview?.phase ?? phase, ref: refCode }) : pool ? jobs.poolSweep(c, o) : jobs.sweep(c, o));
            }}
          >
            {preview?.count ? `${mint ? 'Mint' : 'Sweep'} ${preview.count}` : 'Sweep'}
          </button>
        </div>
        <p className="note small">Your wallet asks you to approve them together{count > CHUNK ? `, up to ${CHUNK} in one prompt` : ' in one prompt'}.</p>
      </div>
    </Modal>
  );
}

/** A small search box for a list of NFTs: searches as you type (by name or number). */
export function MiniSearch({ value, onChange, placeholder = 'Search name or #', label = 'Search' }) {
  const [text, setText] = useState(value ?? '');
  useEffect(() => setText(value ?? ''), [value]);
  useEffect(() => {
    const t = setTimeout(() => {
      if (text.trim() !== (value ?? '')) onChange(text.trim());
    }, 300);
    return () => clearTimeout(t);
  }, [text, value, onChange]);
  return (
    <label className="mini-search">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <input type="search" value={text} maxLength={64} onChange={(e) => setText(e.target.value)} placeholder={placeholder} aria-label={label} />
      {text && (
        <button type="button" className="mini-search-x" onClick={() => setText('')} aria-label="Clear search">
          ✕
        </button>
      )}
    </label>
  );
}

/**
 * Buy floor: the cheapest `count` NFTs of the collection right now, wherever they are (holder listings,
 * the pool, or a random one from the mint), shown before anything is signed.
 */
export function FloorModal({ c, refCode, onClose, onStart }) {
  const me = useMe();
  const api = useApi();
  const [count, setCount] = useState(1);
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      api(`/api/c/${encodeURIComponent(c.slug)}/floor?count=${count}`)
        .then((d) => live && (setPlan(d), setError('')))
        .catch((e) => live && setError(e.message));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [api, c.slug, count]);
  const max = plan ? Math.max(1, plan.available) : null;
  const [over, setOver] = useState(false); // asked for more than there are: the box shows the most
  useEffect(() => {
    if (max != null && count > max) {
      setCount(max);
      setOver(true);
    }
  }, [max, count]);
  const parts = plan
    ? [
        plan.listings && `${plan.listings.toLocaleString('en-US')} from holder listings`,
        plan.pool && `${plan.pool.toLocaleString('en-US')} from the pool`,
        plan.mint && `${plan.mint.toLocaleString('en-US')} minted (random)`,
      ].filter(Boolean)
    : [];
  return (
    <Modal title="Buy floor" onClose={onClose}>
      <div className="stack sweep-dialog">
        <p className="note small">Buys the cheapest ones in {c.name} right now, wherever they are: holders&apos; listings, the pool or the mint.</p>
        <div className="stack tight" role="group" aria-label="How many">
          <span className="label">How many</span>
          <div className="row gap-xs">
            <button type="button" className="btn ghost small-btn" disabled={count <= 1} onClick={() => (setOver(false), setCount((n) => Math.max(1, n - 1)))} aria-label="Fewer">
              −
            </button>
            <input className="input sweep-n" inputMode="numeric" value={count} onChange={(e) => {
                const n = Math.max(1, Number(e.target.value.replace(/[^0-9]/g, '').slice(0, 7)) || 1);
                setOver(n > (max ?? 1_000_000));
                setCount(Math.min(max ?? 1_000_000, n));
              }} aria-label="How many" />
            <button type="button" className="btn ghost small-btn" disabled={max != null && count >= max} onClick={() => (setOver(false), setCount((n) => Math.min(max ?? 1_000_000, n + 1)))} aria-label="More">
              +
            </button>
          </div>
          {over && max != null && count >= max && <span className="note small">That&apos;s the most you can buy right now.</span>}
        </div>
        {error ? (
          <p className="error">{error}</p>
        ) : !plan ? (
          <p className="note small">Finding the floor…</p>
        ) : plan.count ? (
          <div className="floor-plan">
            <div className="row between wrap gap-s">
              <span className="note small">{parts.join(' · ')}</span>
              <span className="note small">{plan.fromUsd === plan.toUsd ? `${usd(plan.fromUsd)} each` : `${usd(plan.fromUsd)} to ${usd(plan.toUsd)} each`}</span>
            </div>
            <div className="row between">
              <strong>Total</strong>
              <strong>{usd(plan.totalUsd)} + fee</strong>
            </div>
          </div>
        ) : (
          <p className="note">Nothing is for sale or mintable right now.</p>
        )}
        <div className="row">
          <button type="button" className="btn ghost grow" onClick={onClose}>
            Cancel
          </button>
          {me.authenticated ? (
            <button type="button" className="btn primary grow" disabled={!plan?.count} onClick={() => onStart(jobs.floor(c, plan, refCode))}>
              {plan?.count ? `Buy ${plan.count.toLocaleString('en-US')} for ${usd(plan.totalUsd)}` : 'Buy'}
            </button>
          ) : (
            <button type="button" className="btn primary grow" onClick={me.login}>
              Sign in to buy
            </button>
          )}
        </div>
        <p className="note small">Paid in ${symbol} at the live price, plus the fee. Your wallet asks you to approve them together, up to {CHUNK} in one prompt.</p>
      </div>
    </Modal>
  );
}

/** Shows `items` a few at a time with Previous / Next (for short lists that come in one go). */
function usePaged(items, size = 5) {
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(items.length / size));
  const p = Math.min(page, pages);
  return { rows: items.slice((p - 1) * size, p * size), page: p, pages, setPage };
}

function MiniPager({ page, pages, onPage }) {
  if (pages <= 1) return null;
  return (
    <div className="row between mini-pager">
      <button type="button" className="btn ghost small-btn" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        Previous
      </button>
      <span className="note small">
        {page} of {pages}
      </span>
      <button type="button" className="btn ghost small-btn" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        Next
      </button>
    </div>
  );
}

/** One page of a collection's market data (listings filtered and sorted as asked). */
function useCollectionMarket(c, { page = 1, limit = 1, sort = 'price', picked = {}, version, tick, q = '', min = '', max = '' }) {
  const me = useMe();
  const [data, setData] = useState(null);
  const traitQs = Object.entries(picked)
    .flatMap(([t, vs]) => vs.map((v) => `&trait=${encodeURIComponent(`${t}:${v}`)}`))
    .join('');
  useEffect(() => {
    if (!c.collectionAddress) return undefined;
    let live = true;
    const extra = `${q ? `&q=${encodeURIComponent(q)}` : ''}${min ? `&min=${encodeURIComponent(min)}` : ''}${max ? `&max=${encodeURIComponent(max)}` : ''}`;
    fetch(`/api/c/${encodeURIComponent(c.slug)}/market?page=${page}&limit=${limit}&sort=${sort}&me=${me.wallet || ''}${traitQs}${extra}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => live && !d.error && setData(d))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [c.slug, c.collectionAddress, page, limit, sort, me.wallet, traitQs, version, tick, q, min, max]);
  return data;
}

/** Price range (USD) for the listings: two small boxes, applied as you type. */
function PriceRange({ min, max, onChange }) {
  const [lo, setLo] = useState(min);
  const [hi, setHi] = useState(max);
  useEffect(() => {
    const t = setTimeout(() => {
      if (lo !== min || hi !== max) onChange(lo, hi);
    }, 400);
    return () => clearTimeout(t);
  }, [lo, hi, min, max, onChange]);
  const clean = (v) => v.replace(/[^0-9.]/g, '').slice(0, 10);
  return (
    <div className="price-range" role="group" aria-label="Price range in USD">
      <input className="input" inputMode="decimal" value={lo} onChange={(e) => setLo(clean(e.target.value))} placeholder="Min $" aria-label="Lowest price" />
      <span className="note small">to</span>
      <input className="input" inputMode="decimal" value={hi} onChange={(e) => setHi(clean(e.target.value))} placeholder="Max $" aria-label="Highest price" />
    </div>
  );
}

/** The cart: listings picked to buy together, in a bar at the bottom of the screen. */
function CartBar({ cart, onClear, onBuy }) {
  if (!cart.length) return null;
  const total = cart.reduce((n, l) => n + l.usd, 0);
  return (
    <div className="cart-bar" role="region" aria-label="Your cart">
      <div className="cart-bar-in">
        <div className="cart-thumbs" aria-hidden="true">
          {cart.slice(0, 5).map((l) => (l.image ? <Img key={l.id} src={l.image} alt="" /> : <span key={l.id} className="thumb-blank">🍬</span>))}
          {cart.length > 5 && <span className="cart-more">+{cart.length - 5}</span>}
        </div>
        <div className="cart-sum">
          <span className="note small">
            {cart.length} item{cart.length === 1 ? '' : 's'}
          </span>
          <strong>{usd(total)}</strong>
        </div>
        <div className="cart-go">
          <button type="button" className="btn ghost small-btn" onClick={onClear}>
            Clear
          </button>
          <button type="button" className="btn primary" onClick={onBuy}>
            Buy {cart.length}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * "Listed by holders": NFTs holders listed on the marketplace, with trait filters, a name search, a
 * price range, sorting, paging, a cart (pick several, buy them together) and a Sweep button.
 */
export function HolderListings({ c, version, onTraded }) {
  const me = useMe();
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(12);
  const [sort, setSort] = useState('price');
  const [picked, setPicked] = useState({});
  const [q, setQ] = useState('');
  const [range, setRange] = useState({ min: '', max: '' });
  const [cart, setCart] = useState([]);
  const [job, setJob] = useState(null);
  const [edit, setEdit] = useState(null);
  const [sweep, setSweep] = useState(false);
  const [tick, setTick] = useState(0);
  const data = useCollectionMarket(c, { page, limit, sort, picked, version, tick, q, min: range.min, max: range.max });
  const after = (changed) => {
    const wasCart = job?.cart;
    setJob(null);
    setEdit(null);
    if (changed) {
      if (wasCart) setCart([]);
      setTick((t) => t + 1);
      onTraded?.();
    }
  };
  const need = (fn) => (me.authenticated ? fn() : me.login());
  const filter = (next) => {
    setPicked(next);
    setPage(1);
  };
  const search = useCallback((v) => {
    setQ(v);
    setPage(1);
  }, []);
  const priceRange = useCallback((min, max) => {
    setRange({ min, max });
    setPage(1);
  }, []);
  const inCart = (l) => cart.some((x) => x.id === l.id);
  const toggleCart = (l) => setCart((list) => (list.some((x) => x.id === l.id) ? list.filter((x) => x.id !== l.id) : [...list, { id: l.id, usd: l.usd, image: l.image, name: l.name }]));
  if (!c.collectionAddress || !data || !data.listed) return null;
  const searching = Boolean(q || range.min || range.max || Object.keys(picked).length);

  return (
    <section className="stack" id="listings">
      <div className="row between wrap gap-s">
        <h3 className="section-title">Listed by holders</h3>
        <span className="row wrap gap-s">
          <FilterButton traits={data.traits ?? []} picked={picked} onChange={filter} />
          <select
            className="input sort-select"
            value={sort}
            onChange={(e) => {
              setSort(e.target.value);
              setPage(1);
            }}
            aria-label="Sort listings"
          >
            <option value="price">Price: low to high</option>
            <option value="price-desc">Price: high to low</option>
            {data.rarity && <option value="rarity">Rarest first</option>}
            <option value="new">Newest</option>
          </select>
          {!c.suspended && (
            <button type="button" className="btn primary small-btn" onClick={() => need(() => setSweep(true))}>
              Sweep
            </button>
          )}
        </span>
      </div>
      <div className="list-tools">
        <MiniSearch value={q} onChange={search} label="Search listings" />
        <PriceRange min={range.min} max={range.max} onChange={priceRange} />
      </div>
      <ActiveFilters picked={picked} onChange={filter} />
      {data.listings.length ? (
        <div className="thumbs">
          {data.listings.map((l) => (
            <div key={l.id} className={`thumb-actions${inCart(l) ? ' in-cart' : ''}`}>
              <a className="thumb" href={`/nft/${l.asset}`}>
                {l.image ? <Img src={l.image} alt={l.name || ''} loading="lazy" /> : <span className="thumb-blank">🍬</span>}
                {l.rank && (
                  <span className="rank-badge" title={`Rarity rank ${l.rank} of ${data.supply}`}>
                    #{l.rank}
                  </span>
                )}
                <figcaption>{l.name}</figcaption>
              </a>
              {!l.mine && !l.busy && !c.suspended && (
                <button
                  type="button"
                  className={`cart-toggle${inCart(l) ? ' on' : ''}`}
                  onClick={() => need(() => toggleCart(l))}
                  aria-pressed={inCart(l)}
                  aria-label={inCart(l) ? `Take ${l.name || 'this NFT'} out of the cart` : `Add ${l.name || 'this NFT'} to the cart`}
                  title={inCart(l) ? 'In your cart' : 'Add to cart'}
                >
                  {inCart(l) ? '✓' : '+'}
                </button>
              )}
              {l.mine ? (
                <div className="owner-actions">
                  <button type="button" className="btn ghost small-btn" disabled={l.busy} onClick={() => setEdit(l)} title="Change the price">
                    Edit {usd(l.usd)}
                  </button>
                  <button type="button" className="btn ghost small-btn" disabled={l.busy} onClick={() => setJob(jobs.delist(l))}>
                    Delist
                  </button>
                </div>
              ) : (
                <button type="button" className="btn primary small-btn" disabled={l.busy} onClick={() => need(() => setJob(jobs.buy(l)))}>
                  {l.busy ? 'Being bought…' : `Buy ${usd(l.usd)}`}
                </button>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="note">{searching ? 'No listings match that.' : 'No listings match those traits.'}</p>
      )}
      <Pager page={data.page} pages={data.pages} onPage={setPage} limit={limit} onLimit={(n) => (setLimit(n), setPage(1))} total={data.matched} />
      <CartBar cart={job ? [] : cart} onClear={() => setCart([])} onBuy={() => setJob({ ...jobs.buySet(cart), cart: true })} />
      {sweep && (
        <SweepModal
          c={c}
          source="listings"
          traits={data.traits ?? []}
          initial={picked}
          onClose={() => setSweep(false)}
          onStart={(j) => {
            setSweep(false);
            setJob(j);
          }}
        />
      )}
      {job && (job.batch ? <BatchModal job={job} onClose={after} /> : <MarketModal job={job} onClose={after} />)}
      {edit && <PriceEdit listing={edit} onClose={after} />}
    </section>
  );
}

/** The marketplace section of a collection page: stats, chart, collection offers and recent sales. */
export function CollectionMarket({ c, version, onTraded, refCode }) {
  const me = useMe();
  const [job, setJob] = useState(null);
  const [floor, setFloor] = useState(false);
  const [tick, setTick] = useState(0);
  const data = useCollectionMarket(c, { version, tick });
  const offers = usePaged(data?.offers ?? []);
  const sales = usePaged(data?.recent ?? []);
  const after = (changed) => {
    setJob(null);
    if (changed) {
      setTick((t) => t + 1);
      onTraded?.();
    }
  };
  const need = (fn) => (me.authenticated ? fn() : me.login());
  if (!c.collectionAddress) return null;
  if (!data) return <Loader small label="Loading the marketplace" />;

  return (
    <section className="stack market" id="market">
      <div className="row between wrap gap-s">
        <h3 className="section-title">Marketplace</h3>
        {!c.suspended && (
          <span className="row wrap gap-s">
            {data.floorUsd != null && (
              <button type="button" className="btn primary small-btn" onClick={() => setFloor(true)}>
                Buy floor
              </button>
            )}
            {!(me.wallet && me.wallet === c.creator) && (
              <button type="button" className="btn ghost small-btn" onClick={() => need(() => setJob(jobs.offerCollection(c, data.traits)))}>
                Make a collection offer
              </button>
            )}
          </span>
        )}
      </div>
      <div className="market-stats">
        <div className="pool-stat">
          <span className="note small block">Floor</span>
          <span className="big">{data.floorUsd != null ? usd(data.floorUsd) : '—'}</span>
          {data.floorSource && data.floorSource !== 'listings' && <span className="note small block">{data.floorSource === 'pool' ? 'from the pool' : 'mint price'}</span>}
        </div>
        <div className="pool-stat">
          <span className="note small block">Top offer</span>
          <span className="big">{data.topOfferUsd != null ? usd(data.topOfferUsd) : '—'}</span>
        </div>
        <div className="pool-stat">
          <span className="note small block">Listed</span>
          <span className="big">{data.listed.toLocaleString()}</span>
        </div>
        <div className="pool-stat">
          <span className="note small block">Volume</span>
          <span className="big">{usd(data.volumeUsd)}</span>
        </div>
      </div>
      {data.royaltyPct ? <p className="note small">{data.royaltyPct}% of every sale goes to the creator.</p> : null}

      <MarketChart slug={c.slug} version={`${version}-${tick}`} />

      <AuctionStrip collectionId={c.id} title="Live auctions" version={`${version}-${tick}`} />

      {!data.listed && <p className="note">Nothing listed yet. Holders can list from their NFTs above or from the NFT&apos;s page.</p>}

      {data.offers.length > 0 && (
        <div className="card stack">
          <h3 className="section-title">Collection offers</h3>
          <p className="note small">For any NFT in this collection, or only ones with certain traits. Holders accept with one they own.</p>
          <ul className="list">
            {offers.rows.map((o) => (
              <OfferRow key={o.id} o={o}>
                {o.mine ? (
                  <button type="button" className="btn ghost small-btn" disabled={o.busy} onClick={() => setJob(jobs.cancelOffer(o))}>
                    Cancel
                  </button>
                ) : (
                  <button type="button" className="btn primary small-btn" disabled={o.busy} onClick={() => need(() => setJob(jobs.acceptPick(o, c)))}>
                    {o.busy ? 'Busy…' : 'Accept'}
                  </button>
                )}
              </OfferRow>
            ))}
          </ul>
          <MiniPager page={offers.page} pages={offers.pages} onPage={offers.setPage} />
        </div>
      )}

      {data.recent.length > 0 && (
        <div className="card stack">
          <h3 className="section-title">Recent sales</h3>
          <ul className="list">
            {sales.rows.map((s) => (
              <li key={s.signature}>
                <a href={`/nft/${s.asset}`} className="row gap-s">
                  {s.image && <Img className="mini" src={s.image} alt="" />}
                  <span>{s.name || short(s.asset)}</span>
                </a>
                <span className="note small">
                  <a href={solscanTx(s.signature)} target="_blank" rel="noopener noreferrer">
                    {usd(s.usd)}
                  </a>{' '}
                  · {when(s.at)}
                </span>
              </li>
            ))}
          </ul>
          <MiniPager page={sales.page} pages={sales.pages} onPage={sales.setPage} />
        </div>
      )}
      {floor && (
        <FloorModal
          c={c}
          refCode={refCode}
          onClose={() => setFloor(false)}
          onStart={(j) => {
            setFloor(false);
            setJob(j);
          }}
        />
      )}
      {job && (job.batch ? <BatchModal job={job} onClose={after} /> : <MarketModal job={job} onClose={after} />)}
    </section>
  );
}

/** Buy / list / offer / accept on an NFT's own page. `m` is the NFT's market data, `name` its name. */
export function NftMarket({ address, name, m, onChanged }) {
  const me = useMe();
  const [job, setJob] = useState(null);
  const [edit, setEdit] = useState(null);
  if (!m || !m.tradable) return null;
  const after = (changed) => {
    setJob(null);
    setEdit(null);
    if (changed) onChanged();
  };
  const need = (fn) => (me.authenticated ? fn() : me.login());
  const owner = m.mine;
  if (m.auction) {
    return (
      <div className="card stack nft-market">
        <AuctionBox a={m.auction} name={name} onBid={() => need(() => setJob(jobs.bid(m.auction, name)))} onCancel={() => setJob(jobs.cancelAuction(m.auction))} />
        {m.rarity && (
          <p className="row gap-s">
            <span className="rank-badge inline">#{m.rarity.rank}</span>
            <span className="note small">Rarity rank {m.rarity.rank.toLocaleString()} of {m.rarity.of.toLocaleString()} (1 is the rarest)</span>
          </p>
        )}
        {m.royaltyPct > 0 && <p className="note small">{m.royaltyPct}% of every sale goes to the creator.</p>}
        {job && <MarketModal job={job} onClose={after} />}
      </div>
    );
  }
  return (
    <div className="card stack nft-market">
      {m.poolSale ? (
        <div className="row between wrap gap-s pool-sale">
          <span>
            <span className="note small block">For sale in the pool</span>
            <span className="big-num">{usd(m.poolSale.usd)}</span>
            <span className="note small block">The curve price now, paid in ${symbol}, plus the fee</span>
          </span>
          <button type="button" className="btn primary" disabled={m.poolSale.busy} onClick={() => need(() => setJob(jobs.poolBuy(m.collectionId, address, name)))}>
            {m.poolSale.busy ? 'Being bought…' : 'Buy from the pool'}
          </button>
        </div>
      ) : m.listing ? (
        <div className="row between wrap gap-s">
          <span>
            <span className="note small block">Listed for</span>
            <span className="big-num">{usd(m.listing.usd)}</span>
            <span className="note small block">Paid in ${symbol} at the live price, plus the fee</span>
          </span>
          {owner ? (
            <span className="row gap-s">
              <button type="button" className="btn ghost" onClick={() => setEdit({ id: m.listing.id, usd: m.listing.usd, name })}>
                Change price
              </button>
              <button type="button" className="btn ghost" disabled={m.listing.busy} onClick={() => setJob(jobs.delist(m.listing))}>
                Cancel listing
              </button>
            </span>
          ) : (
            <button type="button" className="btn primary" disabled={m.listing.busy} onClick={() => need(() => setJob(jobs.buy({ ...m.listing, name })))}>
              {m.listing.busy ? 'Being bought…' : 'Buy now'}
            </button>
          )}
        </div>
      ) : (
        <div className="row between wrap gap-s">
          <span className="note">{owner ? 'Not listed.' : 'Not for sale right now. You can still make an offer.'}</span>
          {owner && (
            <span className="row gap-s">
              {m.pool?.sellNetUsd ? (
                <button type="button" className="btn ghost" onClick={() => setJob(jobs.poolSell(m.collectionId, address, name))}>
                  Sell to pool {usd(m.pool.sellNetUsd)}
                </button>
              ) : null}
              <button type="button" className="btn ghost" onClick={() => setJob(jobs.auction({ id: address, name }, m.royaltyPct))}>
                Start an auction
              </button>
              <button type="button" className="btn primary" onClick={() => setJob(jobs.list({ id: address, name }, m.royaltyPct))}>
                List for sale
              </button>
            </span>
          )}
        </div>
      )}
      {!owner && !m.poolSale && (
        <button type="button" className="btn ghost" onClick={() => need(() => setJob(jobs.offerNft(address, name)))}>
          Make an offer
        </button>
      )}
      {m.rarity && (
        <p className="row gap-s">
          <span className="rank-badge inline">#{m.rarity.rank}</span>
          <span className="note small">Rarity rank {m.rarity.rank.toLocaleString()} of {m.rarity.of.toLocaleString()} (1 is the rarest)</span>
        </p>
      )}
      {m.royaltyPct > 0 && <p className="note small">{m.royaltyPct}% of every sale goes to the creator.</p>}

      {m.offers.length > 0 && (
        <div className="stack tight">
          <h3 className="label">Offers on this NFT</h3>
          <ul className="list">
            {m.offers.map((o) => (
              <OfferRow key={o.id} o={o}>
                {o.mine ? (
                  <button type="button" className="btn ghost small-btn" disabled={o.busy} onClick={() => setJob(jobs.cancelOffer(o))}>
                    Cancel
                  </button>
                ) : owner ? (
                  <button type="button" className="btn primary small-btn" disabled={o.busy} onClick={() => setJob(jobs.accept(o, address))}>
                    Accept
                  </button>
                ) : null}
              </OfferRow>
            ))}
          </ul>
        </div>
      )}
      {m.collectionOffers.length > 0 && (
        <div className="stack tight">
          <h3 className="label">Best collection offers</h3>
          <ul className="list">
            {m.collectionOffers.map((o) => (
              <OfferRow key={o.id} o={o}>
                {owner && !o.mine ? (
                  <button type="button" className="btn primary small-btn" disabled={o.busy} onClick={() => setJob(jobs.accept(o, address))}>
                    Accept
                  </button>
                ) : null}
              </OfferRow>
            ))}
          </ul>
        </div>
      )}
      {m.sales.length > 0 && (
        <div className="stack tight">
          <h3 className="label">Sales</h3>
          <ul className="list">
            {m.sales.map((s) => (
              <li key={s.signature}>
                <span className="note small">
                  {short(s.seller)} → {short(s.buyer)}
                </span>
                <span className="note small">
                  <a href={solscanTx(s.signature)} target="_blank" rel="noopener noreferrer">
                    {usd(s.usd)}
                  </a>{' '}
                  · {when(s.at)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {job && <MarketModal job={job} onClose={after} />}
      {edit && <PriceEdit listing={edit} onClose={after} />}
    </div>
  );
}

/** Wallet page: your active listings and offers. */
export function MyMarket() {
  const me = useMe();
  const api = useApi();
  const [data, setData] = useState(null);
  const [job, setJob] = useState(null);
  const [edit, setEdit] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    api('/api/market/mine')
      .then(setData)
      .catch((e) => setError(e.message));
  }, [api]);
  useEffect(() => {
    if (me.authenticated && me.wallet) load();
  }, [load, me.authenticated, me.wallet]);
  if (!me.authenticated) return null;
  if (error) return <p className="error">{error}</p>;
  const received = data?.received ?? [];
  if (!data || (!data.listings.length && !data.offers.length && !received.length && !data.auctions?.length && !data.bids?.length)) return null;
  const after = (changed) => {
    setJob(null);
    setEdit(null);
    if (changed) load();
  };
  return (
    <section className="card stack my-market fit-card">
      {received.length > 0 && (
        <>
          <h2 className="section-title">Offers for you ({received.length})</h2>
          <p className="note small">Offers on NFTs you hold, and collection offers you can fill with any NFT you hold from that collection.</p>
          <ul className="list">
            {received.map((o) => (
              <li key={o.id}>
                <span>
                  <strong>
                    {o.tokens} ${symbol}
                  </strong>{' '}
                  <span className="note small">≈ {usd(o.usdNow)}</span>
                  <span className="note small block">
                    {o.asset ? (
                      <a href={`/nft/${o.asset}`}>For {o.nftName || short(o.asset)}</a>
                    ) : (
                      <a href={`/c/${o.slug}`}>
                        {o.traits ? '' : 'Any '}
                        {o.collectionName}
                        {o.left > 1 ? ` · wants ${o.left}` : ''}
                      </a>
                    )}
                    <TraitChips traits={o.traits} />
                    {o.expiresAt ? ` · ${endsIn(o.expiresAt)}` : ''}
                  </span>
                </span>
                <button
                  type="button"
                  className="btn primary small-btn"
                  disabled={o.busy}
                  onClick={() => setJob(o.asset ? jobs.accept(o, o.asset) : jobs.acceptPick(o, { collectionAddress: o.collectionAddress, slug: o.slug }))}
                >
                  {o.busy ? 'Busy…' : 'Accept'}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {data.listings.length > 0 && (
        <>
          <h2 className="section-title">Your listings ({data.listings.length})</h2>
          <div className="thumbs fill">
            {data.listings.map((l) => (
              <div key={l.id} className="thumb-actions">
                <a className="thumb" href={`/nft/${l.asset}`} title={l.collectionName}>
                  {l.image ? <Img src={l.image} alt={l.name || ''} loading="lazy" /> : <span className="thumb-blank">🍬</span>}
                  <figcaption>{l.name}</figcaption>
                </a>
                <div className="row gap-xs">
                  <button type="button" className="btn ghost small-btn grow" onClick={() => setEdit(l)}>
                    {usd(l.usd)}
                  </button>
                  <button type="button" className="btn ghost small-btn" disabled={l.busy} onClick={() => setJob(jobs.delist(l))} title="Cancel listing" aria-label="Cancel listing">
                    ✕
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      {data.offers.length > 0 && (
        <>
          <h2 className="section-title">Your offers ({data.offers.length})</h2>
          <ul className="list">
            {data.offers.map((o) => (
              <li key={o.id}>
                <span>
                  <strong>
                    {o.tokens} ${symbol}
                  </strong>{' '}
                  <span className="note small">≈ {usd(o.usdNow)}</span>
                  <span className="note small block">
                    {o.asset ? (
                      <a href={`/nft/${o.asset}`}>{o.nftName || short(o.asset)}</a>
                    ) : (
                      <a href={`/c/${o.slug}`}>{o.quantity > 1 ? `${o.left} of ${o.quantity} from` : o.traits ? 'From' : 'Any'} {o.collectionName}</a>
                    )}
                    <TraitChips traits={o.traits} />
                    {o.expiresAt ? ` · ${endsIn(o.expiresAt)}` : ''}
                  </span>
                </span>
                <button type="button" className="btn ghost small-btn" disabled={o.busy} onClick={() => setJob(jobs.cancelOffer(o))}>
                  Cancel
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <MyAuctions auctions={data.auctions ?? []} bids={data.bids ?? []} />
      {job && <MarketModal job={job} onClose={after} />}
      {edit && <PriceEdit listing={edit} onClose={after} />}
    </section>
  );
}
