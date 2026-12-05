'use client';

import { useEffect, useState } from 'react';
import { symbol } from './client';
import Loader from './Loader';

// $CANDYBOOK price chart from DexScreener. Asks the server which pair to show every few minutes, so it
// moves from the pump.fun bonding curve to the PumpSwap pool by itself when the token graduates.

const REFRESH_MS = 5 * 60_000;

function useTheme() {
  const [theme, setTheme] = useState('light');
  useEffect(() => {
    const read = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
    read();
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => mo.disconnect();
  }, []);
  return theme;
}

export default function TokenChart() {
  const [chart, setChart] = useState(null);
  const [failed, setFailed] = useState(false);
  const theme = useTheme();
  useEffect(() => {
    let live = true;
    const load = () =>
      fetch('/api/chart', { cache: 'no-store' })
        .then((r) => r.json())
        .then((d) => live && (d.chart ? setChart((old) => (old?.pair === d.chart.pair && old?.dex === d.chart.dex ? old : d.chart)) : setFailed(true)))
        .catch(() => live && setFailed(true));
    load();
    const t = setInterval(load, REFRESH_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  if (failed && !chart) return null;
  const src = chart
    ? `https://dexscreener.com/solana/${chart.pair}?embed=1&loadChartSettings=0&info=0&trades=0&tabs=0&chartLeftToolbar=0&chartTheme=${theme}&theme=${theme}&chartStyle=1&chartType=usd&interval=15`
    : null;
  return (
    <section className="stack token-chart">
      <div className="row between wrap gap-s">
        <h2 className="section-title big">${symbol} chart</h2>
        {chart && (
          <span className="row gap-s wrap">
            {chart.dexName && <span className="pill-s">{chart.dexName}</span>}
            <a className="btn ghost small-btn" href={chart.url} target="_blank" rel="noopener noreferrer">
              Open on DexScreener ↗
            </a>
          </span>
        )}
      </div>
      <div className="chart-frame card">
        {src ? <iframe key={src} src={src} title={`$${symbol} price chart`} loading="lazy" allow="clipboard-write" /> : <Loader small label="Loading the chart" />}
      </div>
    </section>
  );
}
