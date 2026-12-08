'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Loader from './Loader';
import Img from './Img';
import VerifiedIcon from './VerifiedIcon';

/*
 * Site search: collections by name, verified creators by name or @username, or any address (a collection,
 * an NFT, or a wallet's Solscan page).
 * Opened by SearchButton (event "cb:search") or Ctrl/Cmd + K.
 */
const compact = (n) => Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

export default function SearchModal() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const input = useRef(null);

  useEffect(() => {
    const show = () => setOpen(true);
    const key = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(true);
      }
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('cb:search', show);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('cb:search', show);
      window.removeEventListener('keydown', key);
    };
  }, []);

  useEffect(() => {
    if (open) setTimeout(() => input.current?.focus(), 20);
  }, [open]);

  useEffect(() => {
    const term = q.trim();
    if (!open || term.length < 2) {
      setRes(null);
      return undefined;
    }
    let live = true;
    setBusy(true);
    const t = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(term)}`, { cache: 'no-store' })
        .then((r) => r.json())
        .then((d) => live && setRes(d))
        .catch(() => live && setRes({ collections: [], profiles: [], address: null }))
        .finally(() => live && setBusy(false));
    }, 220);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, open]);

  if (!open || typeof document === 'undefined') return null;
  const empty = res && !res.collections.length && !res.profiles?.length && !res.address;
  return createPortal(
    <div className="modal-backdrop search-backdrop" onClick={() => setOpen(false)}>
      <div role="dialog" aria-modal="true" aria-label="Search" className="modal wide search-modal" onClick={(e) => e.stopPropagation()}>
        <div className="search-field">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
            <circle cx="10.5" cy="10.5" r="6.5" />
            <path d="M15.5 15.5 20 20" />
          </svg>
          <input ref={input} className="search-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search collections, @creators, or paste an address" aria-label="Search" />
          <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="Close">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        {q.trim().length < 2 ? (
          <p className="note small">Type at least 2 letters. Search a collection or a creator (@username), or paste a collection, NFT or wallet address (or a .sol name) to jump to it.</p>
        ) : busy && !res ? (
          <Loader small label="Searching" />
        ) : empty ? (
          <p className="note">Nothing found for “{q.trim()}”.</p>
        ) : (
          res && (
            <ul className="search-results">
              {res.address && (
                <li>
                  <a href={res.address.href} className="search-row">
                    <span className="search-thumb blank" aria-hidden="true">
                      #
                    </span>
                    <span className="grow">
                      <strong>{res.address.label}</strong>
                      <span className="note small block mono">{res.address.value}</span>
                    </span>
                  </a>
                </li>
              )}
              {/* collections first, then creators */}
              {res.collections.map((c) => (
                <li key={c.slug}>
                  <a href={`/c/${c.slug}`} className="search-row">
                    {c.image ? <Img className="search-thumb" src={c.image} alt="" /> : <span className="search-thumb blank">🍬</span>}
                    <span className="grow">
                      <strong>
                        {c.name}
                        {c.verified && <VerifiedIcon size={14} />}
                      </strong>
                      <span className="note small block">
                        {c.minted.toLocaleString()} / {c.supply.toLocaleString()} minted
                      </span>
                    </span>
                    <span className={`status-chip ${c.state}`}>{c.stateLabel}</span>
                  </a>
                </li>
              ))}
              {(res.profiles ?? []).map((p) => (
                <li key={`u-${p.wallet}`}>
                  <a href={`/u/${p.wallet}`} className="search-row">
                    {p.avatar ? <Img className="search-thumb round" src={p.avatar} alt="" /> : <span className="search-thumb blank round">@</span>}
                    <span className="grow">
                      <strong>
                        {p.name || `@${p.handle}`}
                        {p.handle && <VerifiedIcon size={14} title="Verified creator" />}
                      </strong>
                      <span className="note small block">
                        {p.handle ? `@${p.handle}` : `${p.wallet.slice(0, 4)}…${p.wallet.slice(-4)}`}
                        {p.followers != null ? ` · ${compact(p.followers)} followers` : ''}
                      </span>
                    </span>
                    <span className="status-chip">{p.handle ? 'Creator' : 'Profile'}</span>
                  </a>
                </li>
              ))}
            </ul>
          )
        )}
      </div>
    </div>,
    document.body
  );
}
