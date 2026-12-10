'use client';

import { useEffect, useState } from 'react';
import Loader from './Loader';
import { usd } from './client';

const big = (n) => {
  if (n == null) return '—';
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e4) return `${(n / 1e3).toFixed(1)}K`;
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
};

/** The burn tracker: $CANDYBOOK burned from fees, treasury income, by source and per day. */
export default function BurnView() {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [range, setRange] = useState(30);
  useEffect(() => {
    fetch('/api/burn', { cache: 'no-store' })
      .then((r) => r.json())
      .then((x) => (x.error ? setError(x.error) : setD(x)))
      .catch(() => setError("Couldn't load the numbers. Try again."));
  }, []);
  if (error) return <p className="error">{error}</p>;
  if (!d) return <Loader label="Counting the burn" />;
  const days = d.days.slice(-range);
  const max = Math.max(...days.map((x) => x.burned), 0);
  const sum = days.reduce((a, x) => a + x.burned, 0);
  return (
    <div className="stack">
      <div className="stat-grid burn-stats">
        <div className="burn-hero">
          <span className="note small">🔥 ${d.symbol} burned</span>
          <strong>{big(d.burned)}</strong>
          <span className="note small">
            {usd(d.burnedUsd)} at today&apos;s price{d.burnedPct != null ? ` · ${d.burnedPct.toFixed(d.burnedPct < 1 ? 3 : 2)}% of all tokens` : ''}
          </span>
        </div>
        <div>
          <span className="note small">To the treasury</span>
          <strong>{big(d.treasury)}</strong>
          <span className="note small">{usd(d.treasuryUsd)}</span>
        </div>
        <div>
          <span className="note small">Payments with a fee</span>
          <strong>{d.payments.toLocaleString()}</strong>
          <span className="note small">mints, sales, launches and more</span>
        </div>
        <div>
          <span className="note small">Supply left</span>
          <strong>{big(d.supply)}</strong>
          <span className="note small">${d.symbol} · {usd(d.priceUsd)} each</span>
        </div>
      </div>

      <div className="card stack">
        <div className="row between wrap gap-s">
          <h2 className="section-title">Burned per day</h2>
          <div className="row gap-xs" role="radiogroup" aria-label="Range">
            {[7, 30, 90].map((n) => (
              <button key={n} type="button" role="radio" aria-checked={range === n} className={`btn small-btn ${range === n ? 'primary' : 'ghost'}`} onClick={() => setRange(n)}>
                {n}d
              </button>
            ))}
          </div>
        </div>
        <p className="note small">
          {big(sum)} ${d.symbol} burned in the last {range} days.
        </p>
        {max > 0 ? (
          <div className="mini-bars tall" role="img" aria-label={`Tokens burned per day, last ${range} days`}>
            {days.map((x) => (
              <span key={x.day} title={`${x.day}: ${big(x.burned)} burned`} style={{ height: `${Math.max(3, (x.burned / max) * 100)}%` }} />
            ))}
          </div>
        ) : (
          <p className="note">Nothing burned in this range yet.</p>
        )}
      </div>

      <div className="grid2">
        <div className="card stack">
          <h2 className="section-title">Where it comes from</h2>
          {d.bySource.length ? (
            d.bySource.map((s) => {
              const top = Math.max(...d.bySource.map((x) => x.burned), 1);
              return (
                <div key={s.kind} className="hbar">
                  <span className="hbar-label">{s.label}</span>
                  <span className="hbar-track">
                    <span style={{ width: `${(s.burned / top) * 100}%` }} />
                  </span>
                  <span className="hbar-n">{big(s.burned)}</span>
                </div>
              );
            })
          ) : (
            <p className="note">No fees yet.</p>
          )}
        </div>
        <div className="card stack">
          <h2 className="section-title">How the burn works</h2>
          <p className="note">
            Every mint, marketplace sale and launch pays a {d.fees.feePct}% fee in ${d.symbol}. Half is burned for good, half goes to the treasury.
          </p>
          <p className="note">
            Hold {usd(d.fees.holderThresholdUsd)} or more of ${d.symbol} and you pay {d.fees.holderFeePct}% instead. It&apos;s checked live on every transaction.
          </p>
          <a className="btn ghost fit" href="/wallet">
            See your fee
          </a>
        </div>
      </div>
    </div>
  );
}
