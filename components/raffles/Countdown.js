'use client';

import { useEffect, useState } from 'react';

/** "2d 4h", "3h 12m", "4m 09s" until `to`; "Ended" after. Ticks every second. */
export function left(ms) {
  if (ms <= 0) return 'Ended';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m ${String(sec).padStart(2, '0')}s`;
}

export function Countdown({ to, onEnd }) {
  const target = new Date(to).getTime();
  const [now, setNow] = useState(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (n >= target) {
        clearInterval(t);
        onEnd?.();
      }
    }, 1000);
    return () => clearInterval(t);
  }, [target, onEnd]);
  if (now == null) return <span suppressHydrationWarning>…</span>;
  return <span suppressHydrationWarning>{left(target - now)}</span>;
}
