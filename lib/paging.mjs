// Page + page size from ?page=&limit= (limit capped at 100), and the totals the client's pager needs.

export const MAX_PAGE_SIZE = 100;

export function pageParams(url, { size = 24, max = MAX_PAGE_SIZE } = {}) {
  const u = typeof url === 'string' ? new URL(url, 'http://x') : url;
  const page = Math.max(1, Math.floor(Number(u.searchParams.get('page')) || 1));
  const limit = Math.min(max, Math.max(1, Math.floor(Number(u.searchParams.get('limit')) || size)));
  return { page, limit, offset: (page - 1) * limit };
}

/** A name search (`?q=`) as a LIKE pattern ("12" finds "Name #12", "#120"…), or null when empty. */
export function nameLike(q) {
  const t = String(q ?? '').trim().slice(0, 64);
  return t ? `%${t.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
}

export const pageInfo = (total, page, limit) => ({ total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) });

/** Page numbers to show: 1 … around the current page … last. Gaps are null. */
export function pageList(page, pages, around = 1) {
  const out = [];
  for (let p = 1; p <= pages; p++) {
    if (p === 1 || p === pages || Math.abs(p - page) <= around) out.push(p);
    else if (out[out.length - 1] !== null) out.push(null);
  }
  return out;
}
