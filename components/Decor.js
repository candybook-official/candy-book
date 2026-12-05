// Floating candies and sprinkles in the background. Purely decorative.
const CANDIES = [
  { x: '6%', y: '14%', r: -18, body: '#FF8FC2', wrap: '#B9A6FF', w: 110, d: 0 },
  { x: '14%', y: '62%', r: 22, body: '#7FE3C4', wrap: '#FFE27A', w: 90, d: 1.2, side: true },
  { x: '4%', y: '84%', r: 8, body: '#FFE27A', wrap: '#FF8FC2', w: 80, d: 2.1 },
  { x: '84%', y: '12%', r: 15, body: '#B9A6FF', wrap: '#7FE3C4', w: 104, d: 0.6 },
  { x: '90%', y: '50%', r: -20, body: '#FF8FC2', wrap: '#FFE27A', w: 88, d: 1.8, side: true },
  { x: '80%', y: '80%', r: -8, body: '#7FE3C4', wrap: '#B9A6FF', w: 96, d: 2.6 },
];

const SPRINKLES = [
  ['10%', '8%', 20, '#FF8FC2'], ['22%', '26%', -30, '#7FE3C4'], ['26%', '86%', 45, '#B9A6FF'],
  ['8%', '42%', -15, '#FFE27A'], ['18%', '94%', 60, '#E2559A'], ['32%', '12%', 10, '#FFE27A'],
  ['72%', '8%', -40, '#7FE3C4'], ['78%', '34%', 25, '#FF8FC2'], ['94%', '28%', -10, '#FFE27A'],
  ['72%', '92%', 50, '#B9A6FF'], ['88%', '70%', -25, '#E2559A'], ['96%', '90%', 15, '#7FE3C4'],
  ['62%', '6%', 30, '#B9A6FF'], ['40%', '94%', -35, '#FF8FC2'], ['58%', '90%', 20, '#FFE27A'],
];

/** One screenful of candies and sprinkles. `mirror` flips it left-right so stacked tiles don't repeat exactly. */
export function DecorLayer({ mirror = false, shift = 0, className = 'decor' }) {
  const fx = (x) => (mirror ? `${100 - parseFloat(x)}%` : x);
  return (
    <div className={className} aria-hidden="true">
      {SPRINKLES.map(([x, y, r, c], i) => (
        <span key={`s${i}`} className="sprinkle" style={{ left: fx(x), top: y, background: c, transform: `rotate(${mirror ? -r : r}deg)` }} />
      ))}
      {CANDIES.map((c, i) => {
        const k = (i + shift) % CANDIES.length;
        const look = CANDIES[k]; // colours and size rotate between tiles
        return (
          <span key={`c${i}`} className={c.side ? 'candy candy-side' : 'candy'} style={{ left: fx(c.x), top: c.y, animationDelay: `${(c.d + shift * 0.7) % 3}s` }}>
            <svg width={look.w} height={look.w / 2} viewBox="0 0 120 60" style={{ transform: `rotate(${mirror ? -c.r : c.r}deg)` }}>
              <path d="M42 30 L12 13 Q5 30 12 47 Z" fill={look.wrap} stroke="var(--outline)" strokeWidth="3" strokeLinejoin="round" />
              <path d="M78 30 L108 13 Q115 30 108 47 Z" fill={look.wrap} stroke="var(--outline)" strokeWidth="3" strokeLinejoin="round" />
              <circle cx="60" cy="30" r="21" fill={look.body} stroke="var(--outline)" strokeWidth="3" />
              <path d="M48 22 Q60 14 70 24" stroke="#FFF6EE" strokeWidth="5" strokeLinecap="round" fill="none" />
            </svg>
          </span>
        );
      })}
    </div>
  );
}

export default function Decor() {
  return <DecorLayer />;
}
