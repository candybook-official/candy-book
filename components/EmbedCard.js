'use client';

import { useEffect, useState } from 'react';
import { usd } from './client';
import Loader from './Loader';
import Img from './Img';

// Small mint card for creators to put on their own site (iframe). Minting happens on Candybook.

export default function EmbedCard({ slug }) {
  const [c, setC] = useState(null);
  const [ref, setRef] = useState('');
  useEffect(() => {
    setRef(new URLSearchParams(window.location.search).get('ref') || '');
    fetch(`/api/c/${encodeURIComponent(slug)}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => setC(d.collection ?? null))
      .catch(() => setC(null));
  }, [slug]);
  if (!c) return <div className="embed-card"><Loader small /></div>;
  // Third-party collections have no mint: link to their marketplace page instead.
  if (c.external) {
    return (
      <div className="embed-card">
        <div className="embed-img">{c.image ? <Img src={c.image} alt="" /> : <span aria-hidden="true">🍬</span>}</div>
        <div className="stack tight">
          <strong className="col-card-name">{c.name}</strong>
          <a className="btn primary" href={`/c/${c.slug}`} target="_blank" rel="noopener noreferrer">
            Trade on Candybook
          </a>
        </div>
      </div>
    );
  }
  const pct = c.supply ? Math.min(100, (c.minted / c.supply) * 100) : 0;
  const soldOut = c.minted >= c.supply;
  const href = `/c/${c.slug}${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`;
  const label = soldOut ? 'Sold out' : c.phase === 'ended' ? 'Mint ended' : c.phase === 'upcoming' ? 'Opens soon' : 'Mint now';
  return (
    <div className="embed-card">
      <div className="embed-img">{(c.hidden ? c.hiddenImage : c.image) ? <Img src={c.hidden ? c.hiddenImage : c.image} alt="" /> : <span aria-hidden="true">🍬</span>}</div>
      <div className="stack tight">
        <strong className="col-card-name">{c.name}</strong>
        <p className="note small">
          {c.priceUsd ? usd(c.priceUsd) : 'Free'} · {c.minted.toLocaleString()} / {c.supply.toLocaleString()} minted
        </p>
        <div className="bar">
          <span style={{ width: `${pct}%` }} />
        </div>
        <a className="btn primary" href={href} target="_blank" rel="noopener noreferrer">
          {label}
        </a>
        <p className="note small center-text">on candybook</p>
      </div>
    </div>
  );
}
