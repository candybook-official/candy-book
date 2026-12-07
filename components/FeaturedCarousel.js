'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Img from './Img';

// Featured projects on the home page and /collections (managed in /admin > Featured). One banner sits
// still; two or more slide every 6 seconds, pause while hovered or focused, and can be swiped, stepped with
// the arrows or picked with the dots. Nothing moves on its own for visitors who ask for reduced motion.
// The picture itself opens the banner's link; on phones the button is hidden and the picture runs edge to edge.

const EVERY_MS = 6000;

function click(id) {
  try {
    if (navigator.sendBeacon) navigator.sendBeacon(`/api/featured/${id}/click`);
    else fetch(`/api/featured/${id}/click`, { method: 'POST', keepalive: true }).catch(() => {});
  } catch {
    // counting is best effort
  }
}

function Slide({ b, index, total, current, eager }) {
  const hidden = total > 1 && !current;
  return (
    <div
      className={`feat-slide${b.showText ? ' with-text' : ''}`}
      role={total > 1 ? 'group' : undefined}
      aria-roledescription={total > 1 ? 'slide' : undefined}
      aria-label={total > 1 ? `${index + 1} of ${total}: ${b.title}` : undefined}
      aria-hidden={hidden || undefined}
      inert={hidden || undefined}
    >
      {/* the whole picture opens the link too (on phones it's the only way: the button is hidden there).
          With a dark mode image, the theme picks which one shows (the hidden one isn't downloaded). */}
      <a
        className={`feat-media${b.imageDark ? ' has-dark' : ''}`}
        href={b.link}
        onClick={() => click(b.id)}
        {...(b.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
        aria-label={`${b.title}: ${b.button}`}
        draggable={false}
      >
        <Img className="feat-img-light" src={b.image} alt="" loading={eager ? 'eager' : 'lazy'} draggable={false} />
        {b.imageDark && <Img className="feat-img-dark" src={b.imageDark} alt="" loading={eager ? 'eager' : 'lazy'} draggable={false} />}
      </a>
      <div className="feat-over">
        {b.showText && (
          <div className="feat-text">
            <h3 className="feat-title">{b.title}</h3>
            {b.body && <p className="feat-body">{b.body}</p>}
          </div>
        )}
        <a
          className="btn primary feat-btn"
          href={b.link}
          onClick={() => click(b.id)}
          {...(b.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
          aria-label={b.showText ? undefined : `${b.button}: ${b.title}`}
        >
          {b.button}
          <span aria-hidden="true">{b.external ? '↗' : '→'}</span>
        </a>
      </div>
    </div>
  );
}

export default function FeaturedCarousel({ items }) {
  const total = items?.length ?? 0;
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const [still, setStill] = useState(false); // reduced motion
  const drag = useRef(null);
  const swiped = useRef(false);
  const go = useCallback((n) => setI(((n % total) + total) % total), [total]);

  useEffect(() => {
    const m = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setStill(m.matches);
    on();
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);

  useEffect(() => {
    if (total < 2 || paused || still) return undefined;
    const t = setInterval(() => {
      if (!document.hidden) setI((n) => (n + 1) % total);
    }, EVERY_MS);
    return () => clearInterval(t);
  }, [total, paused, still]);

  if (!total) return null;
  if (total === 1) {
    return (
      <div className="feat-carousel single">
        <Slide b={items[0]} index={0} total={1} current eager />
      </div>
    );
  }

  // swipe: a horizontal drag of 50 px or more turns the page
  const down = (e) => {
    if (e.pointerType === 'mouse') return;
    drag.current = { x: e.clientX, y: e.clientY };
    swiped.current = false;
  };
  const up = (e) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(e.clientY - d.y)) {
      swiped.current = true; // the tap that ends a swipe must not open the banner's link
      go(i + (dx < 0 ? 1 : -1));
    }
  };

  return (
    <div
      className="feat-carousel"
      role="region"
      aria-roledescription="carousel"
      aria-label="Featured projects"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setPaused(false)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') go(i + 1);
        if (e.key === 'ArrowLeft') go(i - 1);
      }}
    >
      <div
        className="feat-viewport"
        onPointerDown={down}
        onPointerUp={up}
        onPointerCancel={() => (drag.current = null)}
        onClickCapture={(e) => {
          if (swiped.current) {
            swiped.current = false;
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
        <div className="feat-track" style={{ transform: `translateX(-${i * 100}%)` }} aria-live={paused || still ? 'polite' : 'off'}>
          {items.map((b, n) => (
            <Slide key={b.id} b={b} index={n} total={total} current={n === i} eager={n === 0} />
          ))}
        </div>
        <button type="button" className="feat-arrow prev" onClick={() => go(i - 1)} aria-label="Previous project">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </button>
        <button type="button" className="feat-arrow next" onClick={() => go(i + 1)} aria-label="Next project">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 5l7 7-7 7" />
          </svg>
        </button>
      </div>
      <div className="feat-dots" role="group" aria-label="Choose a project">
        {items.map((b, n) => (
          <button key={b.id} type="button" className={`feat-dot${n === i ? ' on' : ''}`} onClick={() => go(n)} aria-label={`Show ${b.title}`} aria-current={n === i || undefined}>
            {n === i && !paused && !still && <span className="feat-dot-fill" key={i} />}
          </button>
        ))}
      </div>
    </div>
  );
}
