// Little animated scenes for a collection's launch, drawn in SVG + CSS (no libraries, no images):
//   'upload'  candies fly out of an open box up into a storage cloud (zip upload, storage upload)
//   'check'   a magnifying glass sweeps over a row of candies (checking the zip)
//   'deploy'  candies drop into a gumball machine that fills up with the progress (deploying on Solana)
//   'live'    a burst of confetti around a big tick
// Everything holds still for visitors who ask for reduced motion.

const COLORS = ['#FF8FC2', '#7FE3C4', '#B9A6FF', '#FFE27A', '#8FD3FF', '#FFB38A'];
const OUT = 'var(--outline)';

/** A wrapped candy centred on 0,0. */
function Candy({ c = '#FF8FC2', s = 1 }) {
  return (
    <g transform={`scale(${s})`}>
      <path d="M -14 0 L -24 -9 L -24 9 Z M 14 0 L 24 -9 L 24 9 Z" fill={c} stroke={OUT} strokeWidth="3" strokeLinejoin="round" />
      <rect x="-14" y="-10" width="28" height="20" rx="8" fill={c} stroke={OUT} strokeWidth="3" />
      <path d="M -6 -9 L -10 9 M 2 -9 L -2 9 M 10 -9 L 6 9" stroke="#FFFFFF" strokeWidth="2.5" opacity=".7" />
    </g>
  );
}

function Upload() {
  return (
    <svg viewBox="0 0 400 200" className="ls-svg" aria-hidden="true">
      {/* storage cloud */}
      <g className="ls-bob">
        <path
          d="M 262 86 a 30 30 0 0 1 8 -58 a 38 38 0 0 1 70 6 a 26 26 0 0 1 14 52 Z"
          fill="var(--surface)"
          stroke={OUT}
          strokeWidth="4"
          strokeLinejoin="round"
        />
        <path d="M 300 52 l 0 22 m -10 -12 l 10 -10 l 10 10" stroke={OUT} strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </g>
      {/* candies on their way */}
      {COLORS.map((c, i) => (
        <g key={i} className="ls-fly" style={{ animationDelay: `${i * 0.38}s` }}>
          <Candy c={c} s={0.8} />
        </g>
      ))}
      {/* the open box */}
      <path d="M 40 130 L 70 112 L 150 112 L 120 130 Z" fill="#B9A6FF" stroke={OUT} strokeWidth="4" strokeLinejoin="round" />
      <rect x="40" y="130" width="80" height="54" rx="6" fill="#FF8FC2" stroke={OUT} strokeWidth="4" />
      <path d="M 120 130 L 150 112 L 150 166 L 120 184 Z" fill="#E2559A" stroke={OUT} strokeWidth="4" strokeLinejoin="round" />
      <rect x="66" y="144" width="28" height="22" rx="5" fill="#FFF6EE" stroke={OUT} strokeWidth="3" />
      <text x="80" y="160" textAnchor="middle" fontSize="12" fontWeight="700" fill="#3A2140">
        ZIP
      </text>
      <circle className="ls-twinkle" cx="200" cy="40" r="4" fill="#FFE27A" />
      <circle className="ls-twinkle d2" cx="230" cy="150" r="3" fill="#7FE3C4" />
    </svg>
  );
}

function Check() {
  return (
    <svg viewBox="0 0 400 200" className="ls-svg" aria-hidden="true">
      <rect x="30" y="150" width="340" height="10" rx="5" fill="var(--border)" />
      {COLORS.map((c, i) => (
        <g key={i} transform={`translate(${60 + i * 56} 128)`}>
          <g className="ls-hop" style={{ animationDelay: `${i * 0.15}s` }}>
            <Candy c={c} s={0.85} />
          </g>
        </g>
      ))}
      <g className="ls-sweep">
        <circle cx="0" cy="96" r="34" fill="rgba(255,255,255,.35)" stroke={OUT} strokeWidth="6" />
        <path d="M 24 120 L 48 150" stroke={OUT} strokeWidth="12" strokeLinecap="round" />
        <path d="M 24 120 L 48 150" stroke="#B9A6FF" strokeWidth="5" strokeLinecap="round" />
      </g>
    </svg>
  );
}

// gumball spots inside the machine's globe (centre 200,82, radius 58), filled bottom-up
const BALLS = (() => {
  const spots = [];
  for (let y = 128; y >= 36; y -= 15) {
    for (let x = 146; x <= 254; x += 15) {
      const dx = x - 200 + (((y / 15) | 0) % 2 ? 7 : 0);
      if (Math.hypot(dx, y - 82) <= 50) spots.push([200 + dx, y]);
    }
  }
  return spots;
})();

function Deploy({ pct }) {
  const shown = Math.round((Math.max(0, Math.min(100, pct)) / 100) * BALLS.length);
  return (
    <svg viewBox="0 0 400 200" className="ls-svg" aria-hidden="true">
      {/* falling candies */}
      {[0, 1, 2].map((i) => (
        <g key={i} className="ls-drop" style={{ animationDelay: `${i * 0.6}s` }}>
          <circle cx="200" cy="2" r="7" fill={COLORS[(i * 2) % 6]} stroke={OUT} strokeWidth="2.5" />
        </g>
      ))}
      {/* globe */}
      <circle cx="200" cy="82" r="60" fill="color-mix(in srgb, #D9C8FF 30%, var(--surface))" stroke={OUT} strokeWidth="5" />
      {BALLS.slice(0, shown).map(([x, y], i) => (
        <circle key={i} className="ls-ball" cx={x} cy={y} r="7" fill={COLORS[i % 6]} stroke={OUT} strokeWidth="2.5" />
      ))}
      <path d="M 168 48 a 40 40 0 0 1 22 -16" stroke="#FFFFFF" strokeWidth="6" fill="none" strokeLinecap="round" opacity=".8" />
      <rect x="186" y="16" width="28" height="10" rx="4" fill="#E2559A" stroke={OUT} strokeWidth="4" />
      {/* base */}
      <path d="M 156 138 L 244 138 L 254 190 L 146 190 Z" fill="#FF8FC2" stroke={OUT} strokeWidth="5" strokeLinejoin="round" />
      <circle cx="200" cy="158" r="10" fill="#FFE27A" stroke={OUT} strokeWidth="4" />
      <rect x="186" y="174" width="28" height="12" rx="4" fill="var(--surface)" stroke={OUT} strokeWidth="3" />
      <circle className="ls-twinkle" cx="118" cy="52" r="5" fill="#FFE27A" />
      <circle className="ls-twinkle d2" cx="290" cy="70" r="4" fill="#7FE3C4" />
      <circle className="ls-twinkle d3" cx="278" cy="160" r="4" fill="#FF8FC2" />
    </svg>
  );
}

function Live() {
  return (
    <div className="ls-live" aria-hidden="true">
      {Array.from({ length: 18 }, (_, i) => (
        <span key={i} className="ls-confetti" style={{ '--a': `${i * 20}deg`, '--c': COLORS[i % 6], animationDelay: `${(i % 3) * 0.08}s` }} />
      ))}
      <span className="ls-tick">✓</span>
    </div>
  );
}

export default function LaunchScene({ stage, pct = 0 }) {
  return (
    <div className={`launch-scene ls-${stage}`}>
      {stage === 'upload' && <Upload />}
      {stage === 'check' && <Check />}
      {stage === 'deploy' && <Deploy pct={pct} />}
      {stage === 'live' && <Live />}
    </div>
  );
}
