'use client';

/** Opens the site search (SearchModal listens for this event). */
export default function SearchButton({ onOpen }) {
  return (
    <button
      type="button"
      className="search-btn"
      onClick={() => {
        onOpen?.();
        window.dispatchEvent(new Event('cb:search'));
      }}
      aria-label="Search"
      title="Search (Ctrl K)"
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="M15.5 15.5 20 20" />
      </svg>
    </button>
  );
}
