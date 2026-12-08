'use client';

import { useEffect, useState } from 'react';
import ExploreGrid from '../ExploreGrid';
import ProjectsGrid from './ProjectsGrid';

// /collections: Candybook launches, or listed projects (?tab=projects).
export default function CollectionsTabs() {
  const [tab, setTab] = useState('launched');
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('tab') === 'projects') setTab('projects');
  }, []);
  const go = (t) => {
    setTab(t);
    const url = new URL(window.location.href);
    if (t === 'projects') url.searchParams.set('tab', 'projects');
    else url.searchParams.delete('tab');
    window.history.replaceState(null, '', url);
  };
  return (
    <div className="stack">
      <div className="raffle-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'launched'} className={`raffle-tab${tab === 'launched' ? ' on' : ''}`} onClick={() => go('launched')}>
          Launched on Candybook
        </button>
        <button type="button" role="tab" aria-selected={tab === 'projects'} className={`raffle-tab${tab === 'projects' ? ' on' : ''}`} onClick={() => go('projects')}>
          Listed projects
        </button>
      </div>
      {tab === 'launched' ? <ExploreGrid perPage={20} /> : <ProjectsGrid />}
    </div>
  );
}
