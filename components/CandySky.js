'use client';

import { useEffect, useRef, useState } from 'react';

/*
 * The candy sky behind every page, in three depth layers that each move their own way:
 *   - far:  tiny, soft pieces drifting down like snow, each at its own pace and swaying side to side;
 *           one that drifts off the bottom comes
 *           back at the top as a brand-new piece (new kind, colour and spot),
 *   - middle: candies floating in place, bobbing and gently rocking,
 *   - near: big candies at the sides that float, rock, and shy away from the mouse cursor, then
 *           spring back when it leaves.
 * Scrolling moves each layer at its own speed (parallax) and the mouse nudges the layers.
 * Nothing spins round and round. Everything holds still for reduced motion.
 */

const COLORS = ['#FF8FC2', '#B9A6FF', '#7FE3C4', '#FFE27A', '#8FD3FF'];
// depth: how much the layer moves with scrolling; fall: drifting speed (px per second); shy: pieces move away from the cursor.
const LAYERS = [
  { depth: 0.12, scale: 0.55, opacity: 0.5, fall: 11, shy: false },
  { depth: 0.32, scale: 0.8, opacity: 0.75, fall: 0, shy: true },
  { depth: 0.6, scale: 1.05, opacity: 1, fall: 0, shy: true },
];
const SHY_RADIUS = 150; // px around the cursor
const SHY_PUSH = 70; // how far a piece moves away at most

// Small seeded random, so the sky looks the same on every visit.
function rng(seed) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function Wrapped({ a, b }) {
  return (
    <svg width="100" height="50" viewBox="0 0 120 60">
      <path d="M42 30 L12 13 Q5 30 12 47 Z" fill={b} stroke="var(--outline)" strokeWidth="3" strokeLinejoin="round" />
      <path d="M78 30 L108 13 Q115 30 108 47 Z" fill={b} stroke="var(--outline)" strokeWidth="3" strokeLinejoin="round" />
      <circle cx="60" cy="30" r="21" fill={a} stroke="var(--outline)" strokeWidth="3" />
      <path d="M48 22 Q60 14 70 24" stroke="#FFF6EE" strokeWidth="5" strokeLinecap="round" fill="none" />
    </svg>
  );
}

function Lollipop({ a, b }) {
  return (
    <svg width="56" height="96" viewBox="0 0 56 96">
      <rect x="25" y="48" width="6" height="44" rx="3" fill="#FFF6EE" stroke="var(--outline)" strokeWidth="3" />
      <circle cx="28" cy="28" r="23" fill={a} stroke="var(--outline)" strokeWidth="3" />
      <path d="M28 28 m0 -14 a14 14 0 1 1 -14 14 a9 9 0 1 1 9 -9 a5 5 0 1 1 5 5" fill="none" stroke={b} strokeWidth="4.5" strokeLinecap="round" />
    </svg>
  );
}

function Mint({ a }) {
  return (
    <svg width="54" height="54" viewBox="0 0 54 54">
      <circle cx="27" cy="27" r="23" fill="#FFF6EE" stroke="var(--outline)" strokeWidth="3" />
      {[0, 60, 120, 180, 240, 300].map((r) => (
        <path key={r} d="M27 27 L27 6 A21 21 0 0 1 41 12 Z" fill={a} transform={`rotate(${r} 27 27)`} />
      ))}
      <circle cx="27" cy="27" r="23" fill="none" stroke="var(--outline)" strokeWidth="3" />
    </svg>
  );
}

function Sparkle({ a }) {
  return (
    <svg width="30" height="30" viewBox="0 0 30 30">
      <path d="M15 1 C16.5 11 19 13.5 29 15 C19 16.5 16.5 19 15 29 C13.5 19 11 16.5 1 15 C11 13.5 13.5 11 15 1 Z" fill={a} stroke="var(--outline)" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

const pickKind = (roll) => (roll < 0.28 ? 'sprinkle' : roll < 0.46 ? 'sparkle' : roll < 0.7 ? 'wrapped' : roll < 0.86 ? 'lollipop' : 'mint');

/** A fresh piece: kind, colours, tilt, and (for drifting pieces) its own speed and sway. */
function piece(r, x) {
  return {
    kind: pickKind(r()),
    x,
    rot: Math.round(r() * 80 - 40),
    a: COLORS[Math.floor(r() * COLORS.length)],
    b: COLORS[Math.floor(r() * COLORS.length)],
    delay: (r() * 6).toFixed(2),
    dur: (5 + r() * 4).toFixed(2),
    speed: 0.6 + r() * 0.8, // × the layer's drift speed
    swayAmp: 10 + r() * 22, // px side to side
    swayPeriod: 9 + r() * 7, // seconds
    phase: r() * Math.PI * 2,
  };
}

/*
 * Spread pieces evenly: one per cell of a grid with some jitter, so nothing clumps together.
 * The near layer only uses the side margins. Layers are offset so they fill each other's gaps.
 */
const GRIDS = {
  desktop: [
    { cols: 7, rows: 4 }, // far
    { cols: 5, rows: 3 }, // middle
    { cols: 2, rows: 5, sides: true }, // near
  ],
  phone: [
    { cols: 3, rows: 4 },
    { cols: 2, rows: 3 },
    { cols: 2, rows: 2, sides: true },
  ],
};

function makeSky(width) {
  const r = rng(20261204);
  const grids = width < 700 ? GRIDS.phone : GRIDS.desktop;
  const items = [];
  grids.forEach((g, li) => {
    const shift = li === 1 ? 0.5 : 0; // the middle layer sits between the far layer's cells
    for (let row = 0; row < g.rows; row++) {
      for (let col = 0; col < g.cols; col++) {
        const jx = 0.2 + r() * 0.6;
        const jy = 0.15 + r() * 0.7;
        const x = g.sides ? (col === 0 ? 1 + r() * 6 : 90 + r() * 4) : ((col + jx + shift) / g.cols) * 100 % 100;
        const y = (row + jy) / g.rows;
        items.push({ id: `${li}-${row}-${col}`, gen: 0, layer: li, y, ...piece(r, x) });
      }
    }
  });
  return items;
}

export default function CandySky() {
  const [items, setItems] = useState(null);
  const layerRefs = useRef([]);
  const itemRefs = useRef(new Map());
  // Items live in a ref for the animation loop; state is only touched to swap in new pieces.
  const live = useRef([]);

  useEffect(() => setItems(makeSky(window.innerWidth)), []);
  useEffect(() => {
    live.current = items ?? [];
  }, [items]);

  useEffect(() => {
    if (!items) return undefined;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const fine = window.matchMedia('(pointer: fine)').matches;
    let mouseX = 0.5;
    let mouseY = 0.5;
    let cursor = null; // { x, y } in px while the mouse is over the page
    let frame = 0;
    let last = performance.now();
    const fallen = new Map(); // id -> how far it has drifted down (px)
    const lastY = new Map(); // id -> last on-screen y, to notice when it wraps
    const shy = new Map(); // id -> { x, y } current push away from the cursor
    const swaps = [];

    /** Where a new drifting piece enters: the spot (of a few tries) farthest from pieces near the top. */
    const roomyX = (it, list) => {
      const w = window.innerWidth;
      const near = list.filter((o) => o.id !== it.id && o.layer === it.layer && (lastY.get(o.id) ?? 9999) < window.innerHeight * 0.35).map((o) => (o.x / 100) * w);
      let best = Math.random() * 100;
      let bestGap = -1;
      for (let i = 0; i < 8; i++) {
        const x = 2 + Math.random() * 96;
        const gap = near.length ? Math.min(...near.map((n) => Math.abs(n - (x / 100) * w))) : w;
        if (gap > bestGap) {
          bestGap = gap;
          best = x;
        }
      }
      return best;
    };

    const draw = (now) => {
      const dt = Math.min(0.1, (now - last) / 1000); // seconds; capped so a hidden tab doesn't jump
      last = now;
      const w = window.innerWidth;
      const h = window.innerHeight + 240;
      const s = still ? 0 : window.scrollY;
      for (const it of live.current) {
        const el = itemRefs.current.get(it.id);
        if (!el) continue;
        const layer = LAYERS[it.layer];
        const f = (fallen.get(it.id) ?? 0) + (still ? 0 : layer.fall * it.speed * dt);
        fallen.set(it.id, f);
        const raw = it.y * h + f - s * layer.depth;
        const y = (((raw % h) + h) % h) - 120;
        if (layer.fall) {
          const prev = lastY.get(it.id);
          // Drifted off the bottom (and came back in at the top): make it a brand-new piece.
          if (prev != null && prev - y > h / 2) swaps.push(it.id);
          lastY.set(it.id, y);
        }
        // Shy pieces ease away from the cursor and spring back when it leaves.
        let push = shy.get(it.id) ?? { x: 0, y: 0 };
        if (layer.shy && !still) {
          let tx = 0;
          let ty = 0;
          if (cursor) {
            const dx = (it.x / 100) * w + 30 - cursor.x;
            const dy = y + 30 - cursor.y;
            const d = Math.hypot(dx, dy);
            if (d < SHY_RADIUS && d > 0.1) {
              const k = (1 - d / SHY_RADIUS) ** 2 * SHY_PUSH * (it.layer === 2 ? 1 : 0.6);
              tx = (dx / d) * k;
              ty = (dy / d) * k;
            }
          }
          push = { x: push.x + (tx - push.x) * Math.min(1, dt * 6), y: push.y + (ty - push.y) * Math.min(1, dt * 6) };
          shy.set(it.id, push);
        }
        // Drifting pieces sway side to side as they float down, like snow.
        const sway = layer.fall && !still ? Math.sin((now / 1000) * ((2 * Math.PI) / it.swayPeriod) + it.phase) * it.swayAmp : 0;
        el.style.transform = `translate3d(${(push.x + sway).toFixed(1)}px, ${(y + push.y).toFixed(1)}px, 0)`;
      }
      layerRefs.current.forEach((el, li) => {
        if (el) el.style.transform = `translate3d(${((mouseX - 0.5) * LAYERS[li].depth * 24).toFixed(1)}px, ${((mouseY - 0.5) * LAYERS[li].depth * 16).toFixed(1)}px, 0)`;
      });
      if (swaps.length) {
        const ids = new Set(swaps.splice(0));
        setItems((list) => list.map((it) => (ids.has(it.id) ? { ...it, ...piece(Math.random, roomyX(it, list)), gen: it.gen + 1 } : it)));
      }
      frame = still ? 0 : requestAnimationFrame(draw);
    };
    const nudge = () => {
      if (still && !frame) {
        frame = requestAnimationFrame((t) => {
          frame = 0;
          draw(t);
        });
      }
    };
    const move = (e) => {
      if (still || !fine || e.pointerType !== 'mouse') return;
      mouseX = e.clientX / window.innerWidth;
      mouseY = e.clientY / window.innerHeight;
      cursor = { x: e.clientX, y: e.clientY };
    };
    const leave = () => {
      cursor = null;
    };
    frame = requestAnimationFrame(draw);
    window.addEventListener('scroll', nudge, { passive: true });
    window.addEventListener('resize', nudge);
    window.addEventListener('pointermove', move, { passive: true });
    document.addEventListener('mouseleave', leave);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', nudge);
      window.removeEventListener('resize', nudge);
      window.removeEventListener('pointermove', move);
      document.removeEventListener('mouseleave', leave);
    };
    // The loop reads items through `live`, so it starts once and keeps running.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items === null]);

  if (!items) return <div className="candy-sky" aria-hidden="true" />;
  return (
    <div className="candy-sky" aria-hidden="true">
      {LAYERS.map((layer, li) => (
        <div key={li} ref={(el) => (layerRefs.current[li] = el)} className={`sky-layer sky-layer-${li}`} style={{ opacity: layer.opacity }}>
          {items
            .filter((it) => it.layer === li)
            .map((it) => (
              <span key={`${it.id}-${it.gen}`} ref={(el) => (el ? itemRefs.current.set(it.id, el) : itemRefs.current.delete(it.id))} className="sky-item" style={{ left: `${it.x}%` }}>
                <span className={`sky-piece ${it.kind}`} style={{ '--rot': `${it.rot}deg`, '--s': layer.scale, animationDelay: `-${it.delay}s`, animationDuration: `${it.dur}s` }}>
                  {it.kind === 'sprinkle' ? (
                    <i style={{ background: it.a }} />
                  ) : it.kind === 'sparkle' ? (
                    <Sparkle a={it.a} />
                  ) : it.kind === 'wrapped' ? (
                    <Wrapped a={it.a} b={it.b} />
                  ) : it.kind === 'lollipop' ? (
                    <Lollipop a={it.a} b={it.b} />
                  ) : (
                    <Mint a={it.a} />
                  )}
                </span>
              </span>
            ))}
        </div>
      ))}
    </div>
  );
}
