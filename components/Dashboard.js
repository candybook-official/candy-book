'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { refreshMe, sol, solscanTx, useApi, useMe } from './client';
import { CollectionCard } from './ExploreGrid';
import Pager from './Pager';
import Loader from './Loader';
import Img from './Img';
import CancelCollection from './CancelCollection';

// The creator's collections: setup status, launched collections (Manage opens the creator tools).

const SETUP_LABEL = {
  DRAFT: 'Needs a zip',
  CHECKING: 'Checking zip',
  INVALID: 'Zip needs fixing',
  READY: 'Ready to pay',
  PAID: 'Starting',
  UPLOADING: 'Uploading',
  DEPLOYING: 'Deploying',
};

function SetupRow({ c, onCancelled }) {
  const pct = c.progressTotal ? Math.round((c.progress / c.progressTotal) * 100) : 0;
  return (
    <div className="card row between setup-row">
      {/* the whole row opens the collection; Cancel sits above that link */}
      <a className="setup-open" href={`/create?id=${c.id}`} aria-label={`Open ${c.name}`} />
      <span className="row">
        {c.image ? <Img className="mini" src={c.image} alt="" /> : <span className="mini blank" aria-hidden="true">🍬</span>}
        <strong>{c.name}</strong>
      </span>
      <span className="row gap-s setup-side">
        <span className="note">
          {SETUP_LABEL[c.status] ?? c.status}
          {['UPLOADING', 'DEPLOYING'].includes(c.status) ? ` · ${pct}%` : ''}
        </span>
        <CancelCollection c={c} onDone={onCancelled} />
      </span>
    </div>
  );
}

function LiveRow({ c }) {
  return (
    <div className="stack tight">
      <CollectionCard c={c} />
      <a className="btn ghost small-btn" href={`/dashboard/${c.id}`}>
        Manage
      </a>
      {c.status === 'ENDING' && <p className="note small">Closing the mint and refunding your deposit…</p>}
      {c.status === 'CLOSED' && c.refundSignature && c.refundSignature !== 'none' && (
        <a className="note small link" href={solscanTx(c.refundSignature)} target="_blank" rel="noopener noreferrer">
          Refunded {sol(c.refundLamports)} SOL
        </a>
      )}
    </div>
  );
}

/** Shown to signed-in users who haven't created a collection yet. */
function CreatorsOnly() {
  return (
    <div className="card center dash-locked">
      <span className="dash-locked-icon" aria-hidden="true">
        🍬
      </span>
      <h1 className="page-title flush">The Dashboard is for creators</h1>
      <p className="note">Create a collection to get access. Your Dashboard is where you follow your launch, see live stats, airdrop, reveal and get paid.</p>
      <div className="row wrap gap-s dash-locked-actions">
        <a className="btn primary" href="/create">
          Create a collection
        </a>
        <a className="btn ghost" href="/">
          Explore collections
        </a>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const me = useMe();
  const api = useApi();
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(12);
  const load = useCallback(() => {
    api(`/api/collections?page=${page}&limit=${limit}`)
      .then((d) => {
        setList(d);
        if (d.pages < page) setPage(d.pages);
      })
      .catch((e) => setError(e.message));
  }, [api, page, limit]);
  // Keep the menus in step (Dashboard link): refresh the saved account once if it disagrees with this list.
  const hasAny = Boolean(list && (list.setup.length || list.total || list.projects?.length));
  const synced = useRef(false);
  useEffect(() => {
    if (list && !synced.current && hasAny !== me.isCreator) {
      synced.current = true;
      refreshMe();
    }
  }, [list, hasAny, me.isCreator]);
  useEffect(() => {
    if (!me.authenticated) return;
    load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [me.authenticated, load]);

  const title = <h1 className="page-title">Your collections</h1>;
  if (!me.ready) return <Loader page />;
  if (!me.authenticated) {
    return (
      <>
        {title}
        <div className="card center signin-card">
          <p className="note">Sign in to see your collections.</p>
          <button type="button" className="btn primary" onClick={me.login}>Sign in</button>
        </div>
      </>
    );
  }
  if (error && !list)
    return (
      <>
        {title}
        <p className="error">{error}</p>
      </>
    );
  if (!list) return <Loader page label="Loading your collections" />;

  const { setup, launched } = list;
  const projects = list.projects ?? [];
  // The Dashboard is for creators: without a collection (started, launched or a claimed project) there's nothing here yet.
  if (!setup.length && !list.total && !projects.length) return <CreatorsOnly />;
  return (
    <div className="stack">
      {title}
      {error && <p className="error">{error}</p>}
      <div className="row between">
        <h2 className="section-title">In progress</h2>
        <a className="btn primary" href="/create">New collection</a>
      </div>
      {setup.length ? setup.map((c) => <SetupRow key={c.id} c={c} onCancelled={load} />) : <p className="note">Nothing in progress.</p>}
      <h2 className="section-title">Launched{list.total ? ` (${list.total})` : ''}</h2>
      {launched.length ? (
        <>
          <div className="col-cards">
            {launched.map((c) => (
              <LiveRow key={c.id} c={c} />
            ))}
          </div>
          <Pager
            page={list.page}
            pages={list.pages}
            onPage={setPage}
            limit={limit}
            total={list.total}
            onLimit={(n) => {
              setLimit(n);
              setPage(1);
            }}
          />
        </>
      ) : (
        <p className="note">No launched collections yet.</p>
      )}
      {projects.length > 0 && (
        <>
          <h2 className="section-title">Your listed projects ({projects.length})</h2>
          <p className="note small">Collections launched elsewhere that you claimed. Edit their Candybook page here.</p>
          <div className="col-cards">
            {projects.map((c) => (
              <div key={c.id} className="stack tight">
                <a className="col-card" href={`/c/${c.slug}`}>
                  <div className="col-card-img">{c.image ? <Img src={c.image} alt="" loading="lazy" /> : <span aria-hidden="true">🍬</span>}</div>
                  <div className="col-card-body">
                    <strong className="col-card-name">{c.name}</strong>
                    <p className="note small">Listed project</p>
                  </div>
                </a>
                <a className="btn ghost small-btn" href={`/dashboard/${c.id}`}>
                  Edit page
                </a>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
