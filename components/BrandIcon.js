import { brandIcon } from '../lib/brand-icons.mjs';

/** A brand's logo (Simple Icons path), or a globe for "website". */
export default function BrandIcon({ id, size = 16 }) {
  if (id === 'web') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M3 12h18M12 3c2.5 2.7 3.6 5.7 3.6 9s-1.1 6.3-3.6 9c-2.5-2.7-3.6-5.7-3.6-9S9.5 5.7 12 3z" />
      </svg>
    );
  }
  const b = brandIcon(id);
  if (!b) return null;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d={b.path} />
    </svg>
  );
}
