'use client';

import { useEffect, useRef, useState } from 'react';
import Pager from '../Pager';
import Loader from '../Loader';
import Img from '../Img';
import VerifiedIcon from '../VerifiedIcon';

// Listed projects: outside collections added to Candybook, 20 a page.
export default function ProjectsGrid() {
  const top = useRef(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(q.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    let live = true;
    fetch(`/api/projects?page=${page}&q=${encodeURIComponent(query)}`, { cache: 'no-store' })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Could not load projects');
        if (live) setData(d);
      })
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [page, query]);

  return (
    <div className="stack" ref={top}>
      <div className="row between wrap gap-s">
        <input className="input market-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search projects" aria-label="Search projects" />
        <a className="btn primary" href="/projects/add">
          Add a project
        </a>
      </div>
      {error ? (
        <p className="error">{error}</p>
      ) : !data ? (
        <Loader label="Loading projects" />
      ) : !data.projects.length ? (
        <div className="card center">
          <p className="note">{query ? 'No projects match that search.' : 'No projects listed yet. Add the first: any verified Solana NFT collection.'}</p>
        </div>
      ) : (
        <>
          <div className="col-cards">
            {data.projects.map((p) => (
              <a key={p.id} className="col-card" href={`/c/${p.slug}`}>
                <div className="col-card-img">{p.image ? <Img src={p.image} alt="" loading="lazy" /> : <span aria-hidden="true">🍬</span>}</div>
                <div className="col-card-body">
                  <strong className="col-card-name">
                    {p.name}
                    {p.verified && <VerifiedIcon size={16} />}
                  </strong>
                  <p className="note small">{p.claimed ? 'Claimed by its team' : 'Listed project'}</p>
                </div>
              </a>
            ))}
          </div>
          <Pager
            page={data.page}
            pages={data.pages}
            onPage={(p) => {
              setPage(p);
              top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
          />
        </>
      )}
    </div>
  );
}
