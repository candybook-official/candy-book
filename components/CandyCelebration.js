'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** An X post about the NFT just bought or minted: its page link shows the NFT's picture as the card. */
function shareUrl(nft, count) {
  const site = typeof window !== 'undefined' ? window.location.origin : '';
  const handle = (() => {
    try {
      const u = new URL(window.__CB?.xUrl || '');
      return u.pathname.replace(/^\/+|\/+$/g, '');
    } catch {
      return '';
    }
  })();
  const what = count > 1 ? `${nft.name} and ${count - 1} more` : nft.name;
  const from = nft.collectionName ? ` from ${nft.collectionName}` : '';
  const text = `Just got ${what}${from} on ${handle ? `@${handle}` : 'Candybook'} 🍬`;
  return `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(`${site}/nft/${nft.asset}`)}`;
}
import { CELEBRATE_EVENT } from './celebrate';

/*
 * "You got it!" — after a mint or a buy (marketplace, pool, sweeps) candies burst out across the
 * screen and the new NFT pops up. Several NFTs show one at a time in a carousel, and every slide
 * gets its own little burst. Mounted once in the root layout; started with celebrate() from celebrate.js.
 */

const OUTLINE = '#3A2140';
const COLORS = ['#FF8FC2', '#B9A6FF', '#7FE3C4', '#FFE27A', '#E2559A', '#8FD3FF'];
const KINDS = ['wrapped', 'wrapped', 'lolli', 'mint', 'bean', 'bear', 'star', 'sprinkle', 'sprinkle'];
const SPRITE = 72; // CSS px each candy is drawn at before scaling

// ── candy drawings (each centred on 0,0 in a SPRITE-sized box) ──

function drawCandy(g, kind, color) {
  const s = SPRITE;
  g.lineJoin = 'round';
  g.lineCap = 'round';
  g.strokeStyle = OUTLINE;
  g.lineWidth = 3;
  if (kind === 'wrapped') {
    for (const dir of [-1, 1]) {
      g.beginPath();
      g.moveTo(dir * s * 0.2, -s * 0.09);
      g.lineTo(dir * s * 0.42, -s * 0.2);
      g.quadraticCurveTo(dir * s * 0.47, 0, dir * s * 0.42, s * 0.2);
      g.lineTo(dir * s * 0.2, s * 0.09);
      g.closePath();
      g.fillStyle = color;
      g.fill();
      g.stroke();
    }
    g.beginPath();
    g.ellipse(0, 0, s * 0.25, s * 0.18, 0, 0, Math.PI * 2);
    g.fillStyle = color;
    g.fill();
    g.stroke();
    g.beginPath();
    g.moveTo(-s * 0.13, -s * 0.06);
    g.quadraticCurveTo(-s * 0.05, -s * 0.13, s * 0.05, -s * 0.12);
    g.strokeStyle = 'rgba(255,255,255,.85)';
    g.lineWidth = 4;
    g.stroke();
  } else if (kind === 'lolli') {
    g.fillStyle = '#fff';
    g.beginPath();
    g.roundRect(-s * 0.04, s * 0.05, s * 0.08, s * 0.4, s * 0.04);
    g.fill();
    g.stroke();
    g.beginPath();
    g.arc(0, -s * 0.08, s * 0.25, 0, Math.PI * 2);
    g.fillStyle = color;
    g.fill();
    g.stroke();
    g.beginPath();
    for (let a = 0, r = 0; a < Math.PI * 5; a += 0.2, r += s * 0.0124) g.lineTo(Math.cos(a) * r, -s * 0.08 + Math.sin(a) * r);
    g.strokeStyle = 'rgba(255,255,255,.9)';
    g.lineWidth = 4;
    g.stroke();
  } else if (kind === 'mint') {
    const r = s * 0.27;
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.fillStyle = '#fff';
    g.fill();
    g.fillStyle = color;
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      g.beginPath();
      g.moveTo(0, 0);
      g.arc(0, 0, r * 0.9, a, a + Math.PI / 6);
      g.closePath();
      g.fill();
    }
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.stroke();
  } else if (kind === 'bean') {
    g.beginPath();
    g.roundRect(-s * 0.26, -s * 0.13, s * 0.52, s * 0.26, s * 0.13);
    g.fillStyle = color;
    g.fill();
    g.stroke();
    g.beginPath();
    g.moveTo(-s * 0.14, -s * 0.05);
    g.lineTo(s * 0.06, -s * 0.05);
    g.strokeStyle = 'rgba(255,255,255,.8)';
    g.lineWidth = 4;
    g.stroke();
  } else if (kind === 'bear') {
    g.fillStyle = color;
    for (const dx of [-1, 1]) {
      g.beginPath();
      g.arc(dx * s * 0.14, -s * 0.22, s * 0.08, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }
    g.beginPath();
    g.moveTo(0, -s * 0.3);
    g.bezierCurveTo(s * 0.24, -s * 0.3, s * 0.3, -s * 0.12, s * 0.26, s * 0.02);
    g.bezierCurveTo(s * 0.33, s * 0.12, s * 0.3, s * 0.3, s * 0.2, s * 0.34);
    g.lineTo(-s * 0.2, s * 0.34);
    g.bezierCurveTo(-s * 0.3, s * 0.3, -s * 0.33, s * 0.12, -s * 0.26, s * 0.02);
    g.bezierCurveTo(-s * 0.3, -s * 0.12, -s * 0.24, -s * 0.3, 0, -s * 0.3);
    g.fill();
    g.stroke();
    g.fillStyle = OUTLINE;
    for (const dx of [-1, 1]) {
      g.beginPath();
      g.arc(dx * s * 0.08, -s * 0.12, s * 0.03, 0, Math.PI * 2);
      g.fill();
    }
    g.beginPath();
    g.arc(0, -s * 0.06, s * 0.05, 0.15 * Math.PI, 0.85 * Math.PI);
    g.lineWidth = 2.5;
    g.stroke();
  } else if (kind === 'star') {
    const r = s * 0.3;
    g.beginPath();
    g.moveTo(0, -r);
    g.quadraticCurveTo(r * 0.18, -r * 0.18, r, 0);
    g.quadraticCurveTo(r * 0.18, r * 0.18, 0, r);
    g.quadraticCurveTo(-r * 0.18, r * 0.18, -r, 0);
    g.quadraticCurveTo(-r * 0.18, -r * 0.18, 0, -r);
    g.fillStyle = color;
    g.fill();
    g.stroke();
  } else {
    // sprinkle
    g.beginPath();
    g.roundRect(-s * 0.2, -s * 0.06, s * 0.4, s * 0.12, s * 0.06);
    g.fillStyle = color;
    g.fill();
    g.lineWidth = 2;
    g.stroke();
  }
}

function makeSprites(dpr) {
  const sprites = [];
  for (const kind of KINDS) {
    for (const color of COLORS) {
      const c = document.createElement('canvas');
      c.width = c.height = Math.ceil(SPRITE * dpr);
      const g = c.getContext('2d');
      if (!g || typeof g.roundRect !== 'function') continue;
      g.scale(dpr, dpr);
      g.translate(SPRITE / 2, SPRITE / 2);
      drawCandy(g, kind, color);
      sprites.push({ img: c, small: kind === 'sprinkle' || kind === 'star' });
    }
  }
  return sprites;
}

/** The particle engine: bursts candies from a point and lets them fall. Stops itself when the screen is clear. */
function useCandyCanvas(canvasRef, enabled) {
  const state = useRef({ parts: [], sprites: null, raf: 0, last: 0, w: 0, h: 0, dpr: 1 });

  // Sizes the canvas to the window (only when it changed: resizing a canvas wipes it).
  const fit = useCallback(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const st = state.current;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (dpr !== st.dpr) st.sprites = null;
    st.dpr = dpr;
    st.w = w;
    st.h = h;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
  }, [canvasRef]);

  const frame = useCallback(
    (now) => {
      const st = state.current;
      const cv = canvasRef.current;
      const g = cv?.getContext('2d');
      if (!g) {
        st.raf = 0;
        return;
      }
      const dt = Math.min(2.5, (now - (st.last || now)) / 16.67 || 1);
      st.last = now;
      g.setTransform(st.dpr, 0, 0, st.dpr, 0, 0);
      g.clearRect(0, 0, st.w, st.h);
      const alive = [];
      for (const p of st.parts) {
        if (p.delay > 0) {
          p.delay -= dt;
          alive.push(p);
          continue;
        }
        p.vx *= Math.pow(p.drag, dt);
        p.vy = p.vy * Math.pow(p.drag, dt) + p.grav * dt;
        p.x += p.vx * dt + Math.sin((p.t += 0.05 * dt) + p.phase) * p.wobble * dt;
        p.y += p.vy * dt;
        p.rot += p.vr * dt;
        p.age += dt;
        const fade = p.age > p.life ? Math.max(0, 1 - (p.age - p.life) / 30) : 1;
        if (fade <= 0 || p.y > st.h + 80 || p.x < -120 || p.x > st.w + 120) continue;
        const pop = Math.min(1, p.age / 6);
        const size = p.size * (0.4 + 0.6 * pop);
        g.globalAlpha = fade;
        g.save();
        g.translate(p.x, p.y);
        g.rotate(p.rot);
        g.drawImage(p.img, -size / 2, -size / 2, size, size);
        g.restore();
        alive.push(p);
      }
      g.globalAlpha = 1;
      st.parts = alive;
      st.raf = alive.length ? requestAnimationFrame(frame) : 0;
      if (!alive.length) g.clearRect(0, 0, st.w, st.h);
    },
    [canvasRef]
  );

  const start = useCallback(() => {
    const st = state.current;
    if (!st.raf) {
      st.last = 0;
      st.raf = requestAnimationFrame(frame);
    }
  }, [frame]);

  /** A burst from (x, y); `power` 1 = the big opening one. */
  const burst = useCallback(
    (x, y, power = 1) => {
      if (!enabled) return;
      const st = state.current;
      fit();
      if (!st.sprites) st.sprites = makeSprites(st.dpr);
      if (!st.sprites.length) return;
      const small = st.w < 640;
      const count = Math.round((small ? 55 : 100) * power);
      const reach = small ? 0.75 : 1;
      for (let i = 0; i < count; i++) {
        const sp = st.sprites[(Math.random() * st.sprites.length) | 0];
        const a = Math.random() * Math.PI * 2;
        const v = (6 + Math.random() * 15) * reach * (0.7 + 0.3 * power);
        st.parts.push({
          img: sp.img,
          x,
          y,
          vx: Math.cos(a) * v,
          vy: Math.sin(a) * v - (3 + Math.random() * 6) * reach,
          grav: 0.32,
          drag: 0.975,
          rot: Math.random() * Math.PI * 2,
          vr: (Math.random() - 0.5) * 0.35,
          size: (sp.small ? 26 + Math.random() * 14 : 38 + Math.random() * 26) * (small ? 0.8 : 1),
          life: 70 + Math.random() * 60,
          age: 0,
          delay: Math.random() * 4,
          wobble: Math.random() * 0.6,
          phase: Math.random() * 6,
          t: 0,
        });
      }
      start();
    },
    [enabled, fit, start]
  );

  /** Candies drifting down from the top of the screen for a moment. */
  const rain = useCallback(
    (n) => {
      if (!enabled) return;
      const st = state.current;
      fit();
      if (!st.sprites) st.sprites = makeSprites(st.dpr);
      if (!st.sprites.length) return;
      const small = st.w < 640;
      for (let i = 0; i < n; i++) {
        const sp = st.sprites[(Math.random() * st.sprites.length) | 0];
        st.parts.push({
          img: sp.img,
          x: Math.random() * st.w,
          y: -60 - Math.random() * 40,
          vx: (Math.random() - 0.5) * 2,
          vy: 2 + Math.random() * 3,
          grav: 0.12,
          drag: 0.99,
          rot: Math.random() * Math.PI * 2,
          vr: (Math.random() - 0.5) * 0.12,
          size: (sp.small ? 22 + Math.random() * 12 : 32 + Math.random() * 20) * (small ? 0.8 : 1),
          life: 400,
          age: 0,
          delay: 10 + Math.random() * 70,
          wobble: 0.4 + Math.random() * 0.8,
          phase: Math.random() * 6,
          t: 0,
        });
      }
      start();
    },
    [enabled, fit, start]
  );

  // Runs while the celebration is open; closing it stops the animation and drops every candy.
  useEffect(() => {
    if (!enabled) return;
    const st = state.current;
    fit();
    window.addEventListener('resize', fit);
    return () => {
      window.removeEventListener('resize', fit);
      if (st.raf) cancelAnimationFrame(st.raf);
      st.raf = 0;
      st.parts = [];
    };
  }, [enabled, fit]);

  return { burst, rain };
}

function NftArt({ nft }) {
  const [state, setState] = useState(nft.image ? 'loading' : 'none');
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (el?.complete && el.naturalWidth) setState('ok');
  }, []);
  return (
    <div className={`cbc-art${state === 'loading' ? ' loading' : ''}`}>
      {nft.image && state !== 'none' && state !== 'error' && (
        // eslint-disable-next-line @next/next/no-img-element
        <img ref={ref} src={nft.image} alt={nft.name || 'Your new NFT'} onLoad={() => setState('ok')} onError={() => setState('error')} draggable={false} />
      )}
      {(state === 'none' || state === 'error') && (
        <svg className="cbc-art-fallback" viewBox="0 0 120 120" aria-hidden="true">
          <path d="M38 48 L14 34 Q8 60 14 86 L38 72 Z M82 48 L106 34 Q112 60 106 86 L82 72 Z" fill="#B9A6FF" stroke={OUTLINE} strokeWidth="4" strokeLinejoin="round" />
          <rect x="34" y="34" width="52" height="52" rx="14" fill="#FF8FC2" stroke={OUTLINE} strokeWidth="4" />
        </svg>
      )}
      {nft.mystery && <span className="cbc-mystery">Revealed soon</span>}
    </div>
  );
}

export default function CandyCelebration() {
  const [nfts, setNfts] = useState([]);
  const [idx, setIdx] = useState(0);
  const [reduced, setReduced] = useState(false);
  const canvasRef = useRef(null);
  const stageRef = useRef(null);
  const doneRef = useRef(null);
  const openedAt = useRef(0);
  const swipe = useRef(null);
  const open = nfts.length > 0;
  const { burst, rain } = useCandyCanvas(canvasRef, open && !reduced);

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    setReduced(Boolean(mq?.matches));
    const onChange = (e) => setReduced(e.matches);
    mq?.addEventListener?.('change', onChange);
    return () => mq?.removeEventListener?.('change', onChange);
  }, []);

  // New NFTs: start the show, or add them to the one that's on screen.
  useEffect(() => {
    const onCelebrate = (e) => {
      const incoming = e.detail ?? [];
      setNfts((cur) => {
        if (!cur.length) {
          openedAt.current = Date.now();
          setIdx(0);
          return incoming;
        }
        const seen = new Set(cur.map((n) => n.asset).filter(Boolean));
        return [...cur, ...incoming.filter((n) => !n.asset || !seen.has(n.asset))];
      });
    };
    window.addEventListener(CELEBRATE_EVENT, onCelebrate);
    return () => window.removeEventListener(CELEBRATE_EVENT, onCelebrate);
  }, []);

  const centre = useCallback(() => {
    const r = stageRef.current?.getBoundingClientRect();
    return r ? [r.left + r.width / 2, r.top + r.height / 2] : [window.innerWidth / 2, window.innerHeight / 2];
  }, []);

  // The big opening burst + a short candy rain.
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      const [x, y] = centre();
      burst(x, y, 1);
      rain(window.innerWidth < 640 ? 26 : 45);
    }, 60);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const close = useCallback(() => {
    setNfts([]);
    setIdx(0);
  }, []);

  const go = useCallback(
    (step) => {
      if (nfts.length < 2) return;
      setIdx((i) => (i + step + nfts.length) % nfts.length);
      requestAnimationFrame(() => {
        const [x, y] = centre();
        burst(x, y, 0.35);
      });
    },
    [nfts.length, centre, burst]
  );

  // Keyboard, focus and no page scrolling behind while it's open.
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const t = setTimeout(() => doneRef.current?.focus({ preventScroll: true }), 350);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      clearTimeout(t);
    };
  }, [open, close, go]);

  if (!open || typeof document === 'undefined') return null;
  const nft = nfts[Math.min(idx, nfts.length - 1)];
  const many = nfts.length > 1;
  const title = many ? `Sweet! ${nfts.length} NFTs are yours` : 'Sweet! It’s yours';

  return createPortal(
    <div
      className="cbc-root"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        // A stray tap right after it opens shouldn't close it.
        if (e.target === e.currentTarget && Date.now() - openedAt.current > 800) close();
      }}
    >
      <div className="cbc-card">
        <h2 className="cbc-title">{title}</h2>
        <div
          className="cbc-stage"
          ref={stageRef}
          onPointerDown={(e) => {
            if (many) swipe.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerUp={(e) => {
            const s = swipe.current;
            swipe.current = null;
            if (!s) return;
            const dx = e.clientX - s.x;
            if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(e.clientY - s.y)) go(dx < 0 ? 1 : -1);
          }}
          onPointerCancel={() => (swipe.current = null)}
        >
          <div className="cbc-pop" key={`${idx}-${nft.asset ?? nft.name}`}>
            <NftArt nft={nft} />
          </div>
          {many && (
            <>
              <button type="button" className="cbc-arrow prev" onClick={() => go(-1)} aria-label="Previous NFT">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M15 5l-7 7 7 7" />
                </svg>
              </button>
              <button type="button" className="cbc-arrow next" onClick={() => go(1)} aria-label="Next NFT">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M9 5l7 7-7 7" />
                </svg>
              </button>
            </>
          )}
        </div>
        <div className="cbc-info" key={`i-${idx}`}>
          <p className="cbc-name">{nft.name}</p>
          {nft.collectionName && <p className="cbc-col">{nft.collectionName}</p>}
        </div>
        {many &&
          (nfts.length <= 10 ? (
            <div className="cbc-dots" role="tablist" aria-label="Your NFTs">
              {nfts.map((n, i) => (
                <button
                  key={`${i}-${n.asset ?? ''}`}
                  type="button"
                  role="tab"
                  aria-selected={i === idx}
                  aria-label={`NFT ${i + 1} of ${nfts.length}`}
                  className={i === idx ? 'on' : ''}
                  onClick={() => i !== idx && go(i - idx)}
                />
              ))}
            </div>
          ) : (
            <p className="cbc-count">
              {idx + 1} / {nfts.length}
            </p>
          ))}
        {nft.asset && (
          <a className="btn cbc-share" href={shareUrl(nft, nfts.length)} target="_blank" rel="noopener noreferrer">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
            </svg>
            Share on X
          </a>
        )}
        <div className="cbc-actions">
          {nft.asset && (
            <a className="btn ghost grow" href={`/nft/${nft.asset}`}>
              View NFT
            </a>
          )}
          <button type="button" className="btn primary grow" onClick={close} ref={doneRef}>
            Awesome!
          </button>
        </div>
      </div>
      <canvas ref={canvasRef} className="cbc-canvas" aria-hidden="true" />
    </div>,
    document.body
  );
}
