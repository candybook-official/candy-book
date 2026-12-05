// The Candybook mark: a wrapped candy whose body is a book.
// Outline colour follows the theme via the --outline CSS variable.
export default function Mark({ width = 200, className = '', title = 'Candybook' }) {
  const height = Math.round((width * 120) / 200);
  const id = `cb-clip-${width}`;
  return (
    <svg
      className={className}
      width={width}
      height={height}
      viewBox="0 0 200 120"
      role="img"
      aria-label={title}
    >
      <defs>
        <clipPath id={id}>
          <rect x="52" y="22" width="96" height="76" rx="14" />
        </clipPath>
      </defs>
      <path d="M56 46 L20 26 Q10 60 20 94 L56 74 Z" fill="#B9A6FF" stroke="var(--outline)" strokeWidth="4" strokeLinejoin="round" />
      <path d="M144 46 L180 26 Q190 60 180 94 L144 74 Z" fill="#B9A6FF" stroke="var(--outline)" strokeWidth="4" strokeLinejoin="round" />
      <path
        d="M27 38 L46 52 M25 60 L46 60 M27 82 L46 68 M173 38 L154 52 M175 60 L154 60 M173 82 L154 68"
        stroke="#3A2140"
        strokeWidth="3"
        strokeLinecap="round"
        fill="none"
        opacity="0.35"
      />
      <rect x="52" y="22" width="96" height="76" rx="14" fill="#FF8FC2" />
      <g clipPath={`url(#${id})`}>
        <path d="M58 112 L104 8 M84 112 L130 8 M110 112 L156 8" stroke="#FFC2DD" strokeWidth="9" />
      </g>
      <path d="M66 22 H70 V98 H66 A14 14 0 0 1 52 84 V36 A14 14 0 0 1 66 22 Z" fill="#E2559A" />
      <rect x="52" y="22" width="96" height="76" rx="14" fill="none" stroke="var(--outline)" strokeWidth="4" />
    </svg>
  );
}
