// Loading states in the Candybook style: the candy logo wiggles and bounces, its wrappers twist,
// and sprinkles and sparkles circle it.

const ORBIT = ['#FF8FC2', '#7FE3C4', '#FFE27A', '#B9A6FF', '#8FD3FF', '#E2559A'];

/** The animated candy logo with orbiting sprinkles. */
export function CandySpinner({ size = 120 }) {
  return (
    <span className="candy-spinner" style={{ '--size': `${size}px` }} aria-hidden="true">
      <span className="spinner-orbit">
        {ORBIT.map((c, i) => (
          <i key={c} style={{ '--i': i, background: c }} className={i % 2 ? 'dot sparkle-dot' : 'dot'} />
        ))}
      </span>
      <svg className="spinner-candy" width={size} height={(size * 120) / 200} viewBox="0 0 200 120">
        <g className="wrap-left">
          <path d="M56 46 L20 26 Q10 60 20 94 L56 74 Z" fill="#B9A6FF" stroke="var(--outline)" strokeWidth="5" strokeLinejoin="round" />
          <path d="M50 52 L28 40 M50 68 L28 80" stroke="var(--outline)" strokeWidth="3" strokeLinecap="round" opacity="0.5" />
        </g>
        <g className="wrap-right">
          <path d="M144 46 L180 26 Q190 60 180 94 L144 74 Z" fill="#B9A6FF" stroke="var(--outline)" strokeWidth="5" strokeLinejoin="round" />
          <path d="M150 52 L172 40 M150 68 L172 80" stroke="var(--outline)" strokeWidth="3" strokeLinecap="round" opacity="0.5" />
        </g>
        <clipPath id="spinner-body">
          <rect x="52" y="22" width="96" height="76" rx="14" />
        </clipPath>
        <rect x="52" y="22" width="96" height="76" rx="14" fill="#FF8FC2" />
        <g clipPath="url(#spinner-body)">
          <g className="stripes">
            {[-60, -20, 20, 60, 100, 140, 180].map((x) => (
              <path key={x} d={`M${x} 110 L${x + 40} 10`} stroke="#FFD3E6" strokeWidth="13" />
            ))}
          </g>
        </g>
        <rect x="52" y="22" width="96" height="76" rx="14" fill="none" stroke="var(--outline)" strokeWidth="5" />
      </svg>
    </span>
  );
}

/** A loading block: the candy logo and a line of text. `page` fills most of the screen. */
export default function Loader({ label = 'Loading', page = false, small = false }) {
  return (
    <div className={`loader${page ? ' page' : ''}${small ? ' small' : ''}`} role="status" aria-live="polite">
      <CandySpinner size={small ? 64 : page ? 150 : 110} />
      <p className="loader-text">
        {label}
        <span className="loader-dots" aria-hidden="true">
          <i>.</i>
          <i>.</i>
          <i>.</i>
        </span>
      </p>
    </div>
  );
}
