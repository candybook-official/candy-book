import Mark from '../Mark';
import ThemeToggle from '../ThemeToggle';
import { DOCS } from './pages';

// The docs layout: a slim header (back to Candybook), the page list on the left, the page on the right.
// On phones the page list folds into a "Pages" menu above the page.

function groups() {
  const out = [];
  for (const d of DOCS) {
    let g = out.find((x) => x.name === d.group);
    if (!g) out.push((g = { name: d.group, docs: [] }));
    g.docs.push(d);
  }
  return out;
}

function Nav({ current, L }) {
  return (
    <nav className="docs-nav" aria-label="Docs">
      {groups().map((g) => (
        <div key={g.name} className="docs-nav-group">
          <p className="label">{g.name}</p>
          {g.docs.map((d) => (
            <a key={d.slug} href={L(d.slug)} className={d.slug === current ? 'on' : undefined} aria-current={d.slug === current ? 'page' : undefined}>
              {d.title}
            </a>
          ))}
        </div>
      ))}
    </nav>
  );
}

export default function DocsShell({ current, L, site, children }) {
  const i = DOCS.findIndex((d) => d.slug === current);
  const prev = DOCS[i - 1];
  const next = DOCS[i + 1];
  return (
    <div className="app-page docs-page">
      <header className="topbar app docs-top">
        <a href={L('')} className="brand" aria-label="Candybook docs home">
          <Mark width={48} title="Candybook" />
          <span className="wordmark small">
            candy<span className="accent">book</span> <span className="docs-tag">docs</span>
          </span>
        </a>
        <div className="actions">
          <a className="btn ghost small-btn" href={`${site}/developers`}>
            API keys
          </a>
          <a className="btn primary small-btn" href={site || '/'}>
            <span className="desktop-only">Open Candybook</span>
            <span className="mobile-only">Open app</span>
          </a>
          <ThemeToggle floating />
        </div>
      </header>
      <div className="container docs-layout">
        <aside className="docs-side">
          <details className="docs-menu">
            <summary className="btn ghost small-btn">Pages</summary>
            <Nav current={current} L={L} />
          </details>
          <div className="docs-side-full">
            <Nav current={current} L={L} />
          </div>
        </aside>
        <div className="docs-main">
          {children}
          <div className="docs-pager">
            {prev ? (
              <a className="card docs-pager-link" href={L(prev.slug)}>
                <span className="note small">Previous</span>
                <strong>{prev.title}</strong>
              </a>
            ) : (
              <span />
            )}
            {next && (
              <a className="card docs-pager-link next" href={L(next.slug)}>
                <span className="note small">Next</span>
                <strong>{next.title}</strong>
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
