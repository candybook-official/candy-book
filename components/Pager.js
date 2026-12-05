'use client';

import { useState } from 'react';
import { pageList } from '../lib/paging.mjs';

export const PAGE_SIZES = [12, 24, 48, 100];

/** 1 2 3 … last, with previous/next, and an optional "per page" picker (up to 100). */
export default function Pager({ page, pages, onPage, limit, onLimit, sizes = PAGE_SIZES, total }) {
  if (pages <= 1 && (!onLimit || (total != null && total <= sizes[0]))) return null;
  const go = (p) => p >= 1 && p <= pages && p !== page && onPage(p);
  return (
    <div className="pager">
      {pages > 1 && (
        <nav className="pager-pages" aria-label="Pages">
          <button type="button" className="pager-btn" onClick={() => go(page - 1)} disabled={page <= 1} aria-label="Previous page">
            ‹
          </button>
          {pageList(page, pages).map((p, i) =>
            p === null ? (
              <span key={`gap-${i}`} className="pager-gap">
                …
              </span>
            ) : (
              <button key={p} type="button" className={`pager-btn${p === page ? ' on' : ''}`} onClick={() => go(p)} aria-current={p === page ? 'page' : undefined}>
                {p}
              </button>
            )
          )}
          <button type="button" className="pager-btn" onClick={() => go(page + 1)} disabled={page >= pages} aria-label="Next page">
            ›
          </button>
        </nav>
      )}
      {onLimit && (
        <label className="pager-size">
          <span className="note small">{total != null ? `${total.toLocaleString()} · ` : ''}Per page</span>
          <select className="input select" value={limit} onChange={(e) => onLimit(Number(e.target.value))}>
            {sizes.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

/** Client-side paging for a list that's already loaded: { page, pages, limit, rows, setPage, setLimit }. */
export function usePagedList(list, size = 24) {
  const [page, setPage] = useState(1);
  const [limit, setLimitRaw] = useState(size);
  const total = list?.length ?? 0;
  const pages = Math.max(1, Math.ceil(total / limit));
  const cur = Math.min(page, pages);
  const rows = list ? list.slice((cur - 1) * limit, cur * limit) : [];
  return {
    page: cur,
    pages,
    limit,
    total,
    rows,
    setPage,
    setLimit: (n) => {
      setLimitRaw(n);
      setPage(1);
    },
  };
}
