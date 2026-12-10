'use client';

import { useEffect, useState } from 'react';
import CandySky from './CandySky';
import Mark from './Mark';
import ThemeToggle from './ThemeToggle';

/*
 * The error screens (page not found, something broke, a collection / NFT / raffle that isn't there):
 * the candy sky drifting behind, a big code where the 0 is a candy with a face, a short message and
 * ways back. `inline` is for use inside a page that already has the site header.
 */

const SITE = (process.env.NEXT_PUBLIC_SITE_URL || '').replace(/\/+$/, '');

/** The main site's address for links. Relative on the main site; absolute on the DAO and docs hosts. */
function useSiteBase() {
  const [base, setBase] = useState('');
  useEffect(() => {
    const h = window.location.host;
    if (SITE && (h.startsWith('dao.') || h.startsWith('docs.'))) setBase(SITE);
  }, []);
  return base;
}

/** A wrapped candy with a face: puzzled for "not found", dizzy for "something broke". */
function CandyFace({ mood = 'puzzled' }) {
  return (
    <svg className={`err-candy ${mood}`} viewBox="0 0 200 130" aria-hidden="true">
      <g className="err-wrap-left">
        <path d="M58 48 L18 26 Q6 65 18 104 L58 82 Z" fill="#B9A6FF" stroke="var(--outline)" strokeWidth="5" strokeLinejoin="round" />
        <path d="M51 55 L27 42 M51 75 L27 88" stroke="var(--outline)" strokeWidth="3" strokeLinecap="round" opacity="0.5" />
      </g>
      <g className="err-wrap-right">
        <path d="M142 48 L182 26 Q194 65 182 104 L142 82 Z" fill="#B9A6FF" stroke="var(--outline)" strokeWidth="5" strokeLinejoin="round" />
        <path d="M149 55 L173 42 M149 75 L173 88" stroke="var(--outline)" strokeWidth="3" strokeLinecap="round" opacity="0.5" />
      </g>
      <clipPath id={`err-body-${mood}`}>
        <rect x="52" y="22" width="96" height="86" rx="18" />
      </clipPath>
      <rect x="52" y="22" width="96" height="86" rx="18" fill="#FF8FC2" />
      <g clipPath={`url(#err-body-${mood})`}>
        {[-40, 0, 40, 80, 120, 160].map((x) => (
          <path key={x} d={`M${x} 120 L${x + 44} 10`} stroke="#FFD3E6" strokeWidth="12" opacity="0.7" />
        ))}
      </g>
      <rect x="52" y="22" width="96" height="86" rx="18" fill="none" stroke="var(--outline)" strokeWidth="5" />
      {/* face */}
      <g className="err-face">
        {mood === 'dizzy' ? (
          <>
            <path d="M74 52 L86 64 M86 52 L74 64" stroke="var(--outline)" strokeWidth="5" strokeLinecap="round" />
            <path d="M114 52 L126 64 M126 52 L114 64" stroke="var(--outline)" strokeWidth="5" strokeLinecap="round" />
            <path d="M84 88 Q92 80 100 88 Q108 96 116 88" fill="none" stroke="var(--outline)" strokeWidth="5" strokeLinecap="round" />
          </>
        ) : (
          <>
            <g className="err-eyes">
              <circle cx="80" cy="60" r="8" fill="#FFF" stroke="var(--outline)" strokeWidth="4" />
              <circle cx="120" cy="60" r="8" fill="#FFF" stroke="var(--outline)" strokeWidth="4" />
              <circle className="err-pupil" cx="83" cy="61" r="3.5" fill="var(--outline)" />
              <circle className="err-pupil" cx="123" cy="61" r="3.5" fill="var(--outline)" />
            </g>
            <ellipse cx="100" cy="88" rx="7" ry="8" fill="var(--outline)" />
          </>
        )}
        <circle cx="68" cy="78" r="6" fill="#E2559A" opacity="0.45" />
        <circle cx="132" cy="78" r="6" fill="#E2559A" opacity="0.45" />
      </g>
    </svg>
  );
}

/** "404" / "500" / "Oops" with the first 0 (or O) drawn as a candy. */
function Code({ code, mood }) {
  const chars = String(code).split('');
  const zero = chars.findIndex((ch) => '0oO'.includes(ch));
  return (
    <div className="err-code" aria-hidden="true">
      {zero < 0 && (
        <span className="err-zero">
          <CandyFace mood={mood} />
        </span>
      )}
      {chars.map((ch, i) =>
        i === zero ? (
          <span key={i} className="err-zero">
            <CandyFace mood={mood} />
          </span>
        ) : (
          <span key={i} className="err-digit">
            {ch}
          </span>
        )
      )}
    </div>
  );
}

/**
 * props: code ("404", "500"), title, text, mood (puzzled | dizzy), actions [{ label, href?, onClick?,
 * primary? }] (default: back home and go back), digest (an error reference to show), inline.
 */
export default function ErrorScreen({ code = '404', title, text, mood, actions, digest, inline = false }) {
  const base = useSiteBase();
  const face = mood ?? (String(code) === '404' ? 'puzzled' : 'dizzy');
  const back = () => (window.history.length > 1 ? window.history.back() : window.location.assign(`${base}/`));
  const list = actions ?? [
    { label: 'Back home', href: `${base}/`, primary: true },
    { label: 'Go back', onClick: back },
  ];
  const links = [
    ['Explore', '/'],
    ['Marketplace', '/market'],
    ['Raffles', '/raffles'],
    ['AI Generator', '/ai'],
    ['Create', '/create'],
  ];
  const body = (
    <main className={`err-main${inline ? ' inline' : ''}`}>
      <section className="err-card" role="alert" aria-live="polite">
        <Code code={code} mood={face} />
        <h1 className="err-title">{title}</h1>
        {text && <p className="err-text">{text}</p>}
        <div className="err-actions">
          {list.map((a) =>
            a.href ? (
              <a key={a.label} className={`btn ${a.primary ? 'primary' : 'ghost'}`} href={a.href}>
                {a.label}
              </a>
            ) : (
              <button key={a.label} type="button" className={`btn ${a.primary ? 'primary' : 'ghost'}`} onClick={a.onClick}>
                {a.label}
              </button>
            )
          )}
        </div>
        {!inline && (
          <nav className="err-links" aria-label="Popular pages">
            {links.map(([label, href]) => (
              <a key={href} className="pill-s" href={`${base}${href}`}>
                {label}
              </a>
            ))}
          </nav>
        )}
        {digest && <p className="err-ref">Reference: {digest}</p>}
      </section>
    </main>
  );
  if (inline) return body;
  return (
    <div className="err-page">
      <CandySky />
      <header className="topbar err-top">
        <a href={`${base}/`} className="brand" aria-label="Candybook home">
          <Mark width={56} title="Candybook" />
          <span className="wordmark small">
            candy<span className="accent">book</span>
          </span>
        </a>
        <ThemeToggle />
      </header>
      {body}
    </div>
  );
}

/** For pages that load one thing (a collection, an NFT, a raffle): "not found" or "couldn't load". */
export function LoadError({ error, what = 'page', home = '/' }) {
  const missing = /not found|wasn.t found|no such|doesn.t exist|isn.t an? |not an? valid|invalid/i.test(String(error));
  if (missing) {
    return (
      <ErrorScreen
        inline
        code="404"
        title={`${what[0].toUpperCase()}${what.slice(1)} not found`}
        text={`There's no ${what} at this link. It may have been removed, or the link has a typo.`}
        actions={[
          { label: 'Explore collections', href: home, primary: true },
          { label: 'Marketplace', href: '/market' },
        ]}
      />
    );
  }
  return (
    <ErrorScreen
      inline
      code="Oops"
      mood="dizzy"
      title={`Couldn't load this ${what}`}
      text={String(error || 'Something went wrong.')}
      actions={[
        { label: 'Try again', onClick: () => window.location.reload(), primary: true },
        { label: 'Back home', href: '/' },
      ]}
    />
  );
}
