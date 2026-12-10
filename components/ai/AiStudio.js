'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Modal, useApi, useMe } from '../client';
import { SignInCard } from '../SignInGate';
import Loader from '../Loader';
import { CostLine, CreditsBar, ImagePick, ModelFields, ModelPicker, Tile, WriteButton, cleanValues, money, useCharge, usePoll, useWriter } from './shared';

// The AI Generator page: make images, build collections, train styles, see past runs.

const TABS = [
  { id: 'create', label: 'Create' },
  { id: 'collections', label: 'Collections' },
  { id: 'styles', label: 'Styles' },
  { id: 'history', label: 'History' },
];

const MODES = [
  { id: 'traits', title: 'Trait layers', text: 'The AI draws each trait (backgrounds, bodies, hats…) as its own layer; we stack them into every NFT with exact attributes and rarity.' },
  { id: 'remix', title: 'From your images', text: 'Have a few images? Every NFT starts from one of them and keeps your character and style, with new outfits, backgrounds and more. Your originals can be NFTs too.' },
  { id: 'variations', title: 'Prompt variations', text: 'One prompt template with lists of options; every NFT is its own image. Review them all and re-roll any you don’t like.' },
  { id: 'freeform', title: 'Pick your images', text: '1/1s and small sets: pick images you made (or upload your own) and type each one’s traits.' },
];

/** Adds images to a freeform collection (or a new one). */
function AddToCollection({ files, onClose }) {
  const api = useApi();
  const router = useRouter();
  const [list, setList] = useState(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    api('/api/ai/projects')
      .then((r) => setList(r.projects.filter((p) => p.mode === 'freeform')))
      .catch((e) => setError(e.message));
  }, [api]);
  async function add(id) {
    setBusy(true);
    setError('');
    try {
      let pid = id;
      if (!pid) pid = (await api('/api/ai/projects', { method: 'POST', body: { name, mode: 'freeform' } })).project.id;
      await api(`/api/ai/projects/${pid}/action`, { method: 'POST', body: { action: 'add', files } });
      router.push(`/ai/collections/${pid}`);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <Modal title={`Add ${files.length} image${files.length === 1 ? '' : 's'} to a collection`} onClose={onClose}>
      <div className="stack">
        {!list ? (
          <Loader />
        ) : (
          list.map((p) => (
            <button key={p.id} type="button" className="btn ghost" disabled={busy} onClick={() => add(p.id)}>
              {p.name} · {p.items} NFTs
            </button>
          ))
        )}
        <div className="field">
          <span className="label">Or start a new collection</span>
          <div className="row gap-s">
            <input className="input grow" maxLength={32} placeholder="Collection name" value={name} onChange={(e) => setName(e.target.value)} />
            <button type="button" className="btn primary" disabled={busy || !name.trim()} onClick={() => add(null)}>
              {busy ? 'Adding…' : 'Create'}
            </button>
          </div>
        </div>
        {error && <p className="error">{error}</p>}
      </div>
    </Modal>
  );
}

function JobTiles({ jobs, picked, onPick }) {
  return (
    <div className="ai-grid">
      {jobs.flatMap((j) =>
        j.images.length
          ? j.images.map((im, i) => (
              <Tile key={`${j.id}-${i}`} url={im.url} caption={j.prompt} picked={picked?.has(im.file)} onClick={onPick ? () => onPick(im.file) : undefined}>
                <a className="link-btn small" href={`${im.url}&dl=${encodeURIComponent(`candybook-ai-${j.id.slice(0, 8)}-${i}.${im.file.split('.').pop()}`)}`}>
                  Download
                </a>
              </Tile>
            ))
          : [<Tile key={j.id} pending={j.status === 'QUEUED' || j.status === 'RUNNING'} error={j.status === 'FAILED' ? j.error || 'Failed' : null} caption={j.status === 'FAILED' ? j.error : j.prompt} />]
      )}
    </div>
  );
}

function useStyles(api) {
  const [styles, setStyles] = useState([]);
  useEffect(() => {
    api('/api/ai/styles')
      .then((r) => setStyles(r.styles.filter((s) => s.status === 'READY')))
      .catch(() => undefined);
  }, [api]);
  return styles;
}

function CreateTab({ data, reload, onCollections }) {
  const api = useApi();
  const styles = useStyles(api);
  const [modelId, setModelId] = useState(() => data.models[0]?.id ?? '');
  const model = data.models.find((m) => m.id === modelId);
  const [values, setValues] = useState({});
  const [style, setStyle] = useState('');
  const [quote, setQuote] = useState(null);
  const [qErr, setQErr] = useState('');
  const [needs, setNeeds] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [jobs, setJobs] = useState([]);
  const [picked, setPicked] = useState(new Set());
  const [adding, setAdding] = useState(false);
  const [charge, chargeUi] = useCharge();
  const writer = useWriter();
  const resultsRef = useRef(null);

  const body = useMemo(() => ({ model: modelId, input: cleanValues(values), style: style || null }), [modelId, values, style]);

  // Live price.
  const seq = useRef(0);
  useEffect(() => {
    if (!model) return;
    const n = ++seq.current;
    setQErr('');
    setNeeds(false);
    const t = setTimeout(() => {
      api('/api/ai/quote', { method: 'POST', body })
        .then((q) => n === seq.current && setQuote(q))
        .catch((e) => {
          if (n !== seq.current) return;
          setQuote(null);
          if (/required/.test(e.message)) setNeeds(true);
          else setQErr(e.message);
        });
    }, 400);
    return () => clearTimeout(t);
  }, [api, body, model]);

  const pending = jobs.some((j) => j.status === 'QUEUED' || j.status === 'RUNNING');
  usePoll(
    async () => {
      const ids = jobs.filter((j) => j.status === 'QUEUED' || j.status === 'RUNNING').map((j) => j.id);
      if (!ids.length) return;
      const r = await api(`/api/ai/jobs?ids=${ids.join(',')}`).catch(() => null);
      if (!r) return;
      const by = new Map(r.jobs.map((j) => [j.id, j]));
      setJobs((list) => list.map((j) => by.get(j.id) ?? j));
      if (r.jobs.some((j) => j.status === 'FAILED')) reload();
    },
    2500,
    pending
  );

  async function go() {
    setError('');
    if (!quote) return;
    if (!quote.enough) {
      await charge(quote, 'Generate');
      return;
    }
    setBusy(true);
    try {
      const r = await api('/api/ai/generate', { method: 'POST', body });
      setJobs((l) => [r.job, ...l]);
      reload();
      // Phones: the results are below the form, so bring them up.
      if (window.matchMedia('(max-width: 860px)').matches) setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const togglePick = (f) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(f)) n.delete(f);
      else n.add(f);
      return n;
    });

  if (!data.models.length) return <p className="note card">No models are available right now. Check back soon.</p>;
  const usable = styles.filter(() => model?.takesLoras);
  const made = jobs.some((j) => j.images.length);

  return (
    <div className="ai-layout">
      <div className="card stack">
        <h2 className="section-title">Model</h2>
        <ModelPicker
          models={data.models}
          value={modelId}
          onPick={(m) => {
            setModelId(m.id);
            setValues({});
            if (!m.takesLoras) setStyle('');
          }}
        />
        {model && (
          <>
            {model.description && <p className="note small">{model.description.slice(0, 220)}</p>}
            {usable.length > 0 && (
              <label className="field">
                <span className="label">Your style</span>
                <select className="input" value={style} onChange={(e) => setStyle(e.target.value)}>
                  <option value="">None</option>
                  {usable.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <ModelFields
              fields={model.fields}
              value={values}
              onChange={setValues}
              after={{
                prompt: (
                  <WriteButton
                    className="ai-self-start"
                    onClick={async () => {
                      const r = await writer.write('prompt', { purpose: 'image', text: values.prompt ?? '' }, {
                        title: values.prompt ? 'Make my prompt better' : 'Write a prompt',
                        text: values.prompt ? 'The AI adds detail to your prompt: subject, colors, lighting and style.' : 'Say what you want and the AI writes a detailed prompt.',
                        placeholder: 'a gummy bear astronaut',
                      });
                      if (r?.prompt) setValues((v) => ({ ...v, prompt: r.prompt }));
                    }}
                  >
                    {values.prompt ? 'Make my prompt better' : 'Write a prompt with AI'}
                  </WriteButton>
                ),
              }}
            />
            {needs ? <p className="note small">Fill in the fields marked * to see the price.</p> : <CostLine quote={quote} error={qErr} loading />}
            {error && <p className="error">{error}</p>}
            <button type="button" className="btn primary" disabled={busy || !quote} onClick={go} data-umami-event="ai-generate">
              {busy ? 'Starting…' : 'Generate'}
            </button>
          </>
        )}
      </div>
      <div className="stack" ref={resultsRef}>
        {jobs.length ? (
          <div className="card stack">
            <div className="row between wrap gap-s">
              <h2 className="section-title">Results</h2>
              {picked.size > 0 && (
                <button type="button" className="btn primary small" onClick={() => setAdding(true)}>
                  Add {picked.size} to a collection
                </button>
              )}
            </div>
            <p className="note small">Tap images to pick them for a collection. Only you can see them.</p>
            <JobTiles jobs={jobs} picked={picked} onPick={togglePick} />
          </div>
        ) : (
          <div className="card stack center-text">
            <p className="done-mark" aria-hidden="true">✦</p>
            <p className="note">Pick a model, describe what you want and press Generate. Your images show up here.</p>
          </div>
        )}
        {made && (
          <div className="card stack ai-launch">
            <h2 className="section-title">Turn it into a collection</h2>
            <p className="note">Make a whole NFT collection with the same look, add a cover and banner, then launch it on Candybook in a few clicks.</p>
            <button type="button" className="btn primary" onClick={onCollections}>
              Make a collection
            </button>
          </div>
        )}
      </div>
      {adding && <AddToCollection files={[...picked]} onClose={() => setAdding(false)} />}
      {chargeUi}
      {writer.ui}
    </div>
  );
}

function CollectionsTab() {
  const api = useApi();
  const router = useRouter();
  const [list, setList] = useState(null);
  const [name, setName] = useState('');
  const [mode, setMode] = useState('traits');
  const [refs, setRefs] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const m = new URLSearchParams(window.location.search).get('mode');
    if (MODES.some((x) => x.id === m)) setMode(m);
  }, []);
  useEffect(() => {
    api('/api/ai/projects')
      .then((r) => setList(r.projects))
      .catch((e) => setError(e.message));
  }, [api]);
  async function create(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api('/api/ai/projects', { method: 'POST', body: { name, mode, ...(mode === 'remix' && refs.length ? { config: { refs } } : {}) } });
      router.push(`/ai/collections/${r.project.id}`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  return (
    <div className="stack">
      <form className="card stack" onSubmit={create}>
        <h2 className="section-title">New collection</h2>
        <label className="field">
          <span className="label">Name</span>
          <input className="input" maxLength={32} value={name} onChange={(e) => setName(e.target.value)} placeholder="Candy Critters" />
        </label>
        <div className="stack gap-s" role="radiogroup" aria-label="How to make it">
          {MODES.map((m) => (
            <label key={m.id} className={`ai-model${mode === m.id ? ' on' : ''}`} style={{ alignItems: 'flex-start' }}>
              <input type="radio" name="mode" value={m.id} checked={mode === m.id} onChange={() => setMode(m.id)} />
              <span className="stack tight">
                <b>{m.title}</b>
                <span className="note small">{m.text}</span>
              </span>
            </label>
          ))}
        </div>
        {mode === 'remix' && (
          <div className="field">
            <span className="label">Your images (you can add more later)</span>
            <ImagePick value={refs} onChange={setRefs} multiple max={20} label="Add your images" />
          </div>
        )}
        {error && <p className="error">{error}</p>}
        <button type="submit" className="btn primary" disabled={busy || !name.trim()}>
          {busy ? 'Creating…' : 'Start'}
        </button>
      </form>
      {list === null ? (
        <Loader />
      ) : list.length ? (
        <div className="ai-grid">
          {list.map((p) => (
            <Tile key={p.id} url={p.thumb} caption={`${p.name} · ${p.items} NFTs${p.ready ? ' · ready' : ''}`} onClick={() => router.push(`/ai/collections/${p.id}`)} />
          ))}
        </div>
      ) : (
        <p className="note">No collections yet.</p>
      )}
    </div>
  );
}

function StylesTab() {
  const api = useApi();
  const [data, setData] = useState(null);
  const [name, setName] = useState('');
  const [trigger, setTrigger] = useState('');
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [charge, chargeUi] = useCharge();
  const load = useCallback(() => {
    api('/api/ai/styles')
      .then(setData)
      .catch((e) => setError(e.message));
  }, [api]);
  useEffect(load, [load]);
  usePoll(load, 8000, Boolean(data?.styles.some((s) => s.status === 'TRAINING')));

  async function train(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const body = { name, trigger, files };
      const q = await api('/api/ai/styles', { method: 'POST', body: { ...body, quote: true } });
      if (!(await charge(q.quote, 'Train this style'))) return;
      await api('/api/ai/styles', { method: 'POST', body });
      setName('');
      setTrigger('');
      setFiles([]);
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  async function remove(id) {
    try {
      await api(`/api/ai/styles?id=${id}`, { method: 'DELETE' });
      load();
    } catch (err) {
      setError(err.message);
    }
  }
  if (!data) return error ? <p className="error">{error}</p> : <Loader />;
  return (
    <div className="ai-layout">
      <form className="card stack" onSubmit={train}>
        <h2 className="section-title">Train your style</h2>
        {!data.training ? (
          <p className="note">Style training isn&apos;t available yet. Check back soon.</p>
        ) : (
          <>
            <p className="note small">Upload 4 to 50 of your own artworks in one style. Then pick the style with any model marked “Styles” and everything you make looks like your art.</p>
            <label className="field">
              <span className="label">Style name</span>
              <input className="input" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="My candy style" />
            </label>
            <label className="field">
              <span className="label">Trigger word</span>
              <input className="input mono" maxLength={24} value={trigger} onChange={(e) => setTrigger(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))} placeholder="mycandy" />
              <span className="note small">A made-up word that switches the style on in prompts.</span>
            </label>
            <ImagePick value={files} onChange={setFiles} multiple max={50} label="Add your images" />
            {error && <p className="error">{error}</p>}
            <button type="submit" className="btn primary" disabled={busy || files.length < 4 || !name.trim() || trigger.length < 3}>
              {busy ? 'Working…' : 'Train style'}
            </button>
          </>
        )}
      </form>
      <div className="card stack">
        <h2 className="section-title">Your styles</h2>
        {data.styles.length ? (
          data.styles.map((s) => (
            <div key={s.id} className="row between wrap gap-s">
              <span>
                <b>{s.name}</b> <span className="note small mono">{s.trigger}</span>
              </span>
              <span className="row gap-s">
                <span className="pill-s">{s.status === 'TRAINING' ? 'Training…' : s.status === 'READY' ? 'Ready' : 'Failed (credits returned)'}</span>
                {s.status !== 'TRAINING' && (
                  <button type="button" className="link-btn small" onClick={() => remove(s.id)}>
                    Delete
                  </button>
                )}
              </span>
            </div>
          ))
        ) : (
          <p className="note">No styles yet.</p>
        )}
      </div>
      {chargeUi}
    </div>
  );
}

function HistoryTab() {
  const api = useApi();
  const [jobs, setJobs] = useState(null);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [picked, setPicked] = useState(new Set());
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    api(`/api/ai/jobs?page=${page}`)
      .then((r) => {
        setJobs((l) => (page === 1 ? r.jobs : [...(l ?? []), ...r.jobs]));
        setMore(r.jobs.length === 24);
      })
      .catch(() => setJobs((l) => l ?? []));
  }, [api, page]);
  if (!jobs) return <Loader />;
  return (
    <div className="card stack">
      <div className="row between wrap gap-s">
        <p className="note small">Everything you made in the last 30 days. Only you can see it.</p>
        {picked.size > 0 && (
          <button type="button" className="btn primary small" onClick={() => setAdding(true)}>
            Add {picked.size} to a collection
          </button>
        )}
      </div>
      {jobs.length ? (
        <JobTiles
          jobs={jobs}
          picked={picked}
          onPick={(f) =>
            setPicked((s) => {
              const n = new Set(s);
              if (n.has(f)) n.delete(f);
              else n.add(f);
              return n;
            })
          }
        />
      ) : (
        <p className="note">Nothing yet.</p>
      )}
      {more && (
        <button type="button" className="btn ghost" onClick={() => setPage((p) => p + 1)}>
          Load more
        </button>
      )}
      {adding && <AddToCollection files={[...picked]} onClose={() => setAdding(false)} />}
    </div>
  );
}

// ── before any model is switched on ──

const SOON = [
  { title: 'Art from a prompt', text: 'Describe it and get artwork from top image models.', icon: 'wand' },
  { title: 'A whole collection', text: 'Trait layers or prompt lists, stacked into every NFT with exact rarity.', icon: 'stack' },
  { title: 'From your images', text: 'Turn a few of your own images into a full collection in your style.', icon: 'image' },
  { title: 'Metadata written for you', text: 'Names, descriptions and traits for every NFT, ready to launch.', icon: 'pen' },
];

function SoonIcon({ name }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round' };
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true">
      {name === 'wand' && (
        <>
          <path d="M4 20 15 9" {...p} />
          <path d="M15 4v3M18.5 5.5l-2 2M20 9h-3" {...p} />
        </>
      )}
      {name === 'stack' && (
        <>
          <path d="M12 3 3 8l9 5 9-5-9-5Z" {...p} />
          <path d="m3 13 9 5 9-5M3 17.5l9 5 9-5" {...p} />
        </>
      )}
      {name === 'image' && (
        <>
          <rect x="3" y="4" width="18" height="16" rx="3" {...p} />
          <circle cx="9" cy="10" r="2" {...p} />
          <path d="m21 16-5-5-9 9" {...p} />
        </>
      )}
      {name === 'pen' && (
        <>
          <path d="M4 20h4L19 9l-4-4L4 16v4Z" {...p} />
          <path d="m13.5 6.5 4 4" {...p} />
        </>
      )}
    </svg>
  );
}

/** A candy machine still filling up. */
function SoonArt() {
  const o = 'var(--outline, #3A2140)';
  const candies = [
    [70, 70, '#FF8FC2'],
    [96, 58, '#7FE3C4'],
    [122, 72, '#FFE27A'],
    [82, 96, '#B9A6FF'],
    [110, 98, '#FF8FC2'],
    [136, 96, '#7FE3C4'],
    [64, 118, '#FFE27A'],
    [92, 122, '#7FE3C4'],
    [120, 124, '#B9A6FF'],
    [146, 118, '#FF8FC2'],
  ];
  return (
    <svg className="ai-soon-art" viewBox="0 0 210 250" aria-hidden="true">
      <path d="M180 22 Q182 34 194 36 Q182 38 180 50 Q178 38 166 36 Q178 34 180 22 Z" fill="#FFE27A" stroke={o} strokeWidth="3" strokeLinejoin="round" />
      <path d="M26 150 Q27 158 35 159 Q27 160 26 168 Q25 160 17 159 Q25 158 26 150 Z" fill="#B9A6FF" stroke={o} strokeWidth="3" strokeLinejoin="round" />
      <rect x="96" y="8" width="18" height="14" rx="4" fill="#FF8FC2" stroke={o} strokeWidth="4" />
      <circle cx="105" cy="92" r="72" fill="#FFF6FB" stroke={o} strokeWidth="5" />
      <clipPath id="ai-soon-globe">
        <circle cx="105" cy="92" r="66" />
      </clipPath>
      <g clipPath="url(#ai-soon-globe)">
        {candies.map(([x, y, c], i) => (
          <circle key={i} className="ai-soon-candy" style={{ animationDelay: `${i * 0.18}s` }} cx={x} cy={y + 20} r="13" fill={c} stroke={o} strokeWidth="3.5" />
        ))}
      </g>
      <path d="M62 52 Q78 32 104 28" fill="none" stroke="#fff" strokeWidth="9" strokeLinecap="round" opacity=".9" />
      <path d="M48 160 H162 L176 236 H34 Z" fill="#FF8FC2" stroke={o} strokeWidth="5" strokeLinejoin="round" />
      <rect x="76" y="182" width="58" height="34" rx="12" fill="#fff" stroke={o} strokeWidth="4" />
      <circle cx="105" cy="199" r="8" fill="#FFE27A" stroke={o} strokeWidth="3.5" />
      <rect x="26" y="232" width="158" height="12" rx="6" fill="#B9A6FF" stroke={o} strokeWidth="4" />
    </svg>
  );
}

function AiSoon({ data, reload }) {
  return (
    <div className="stack ai-page ai-soon">
      <div className="card ai-soon-hero">
        <SoonArt />
        <div className="ai-soon-text stack">
          <span className="pill-s ai-soon-pill">Warming up</span>
          <h2 className="ai-soon-title">Fresh models are on the way</h2>
          <p className="note">The AI Generator is being stocked with new models. Soon you can go from an idea to a launch-ready collection right here: art, traits, rarity and metadata, packed in the same zip format as a normal upload.</p>
          <CreditsBar balance={data.account.balance} minUsd={data.minTopupUsd} onChanged={reload} />
        </div>
      </div>
      <div className="ai-soon-grid">
        {SOON.map((f) => (
          <div key={f.title} className="card ai-soon-card">
            <span className="ai-soon-icon">
              <SoonIcon name={f.icon} />
            </span>
            <b>{f.title}</b>
            <p className="note small">{f.text}</p>
          </div>
        ))}
      </div>
      <div className="ai-soon-more">
        <span className="note">Meanwhile, launch a collection you already have.</span>
        <a className="btn ghost small" href="/create">
          Launch a collection
        </a>
      </div>
    </div>
  );
}

export default function AiStudio() {
  const me = useMe();
  const api = useApi();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('create');

  const load = useCallback(() => {
    api('/api/ai/studio')
      .then(setData)
      .catch((e) => setError(e.message));
  }, [api]);
  useEffect(() => {
    if (me.authenticated && me.wallet) load();
  }, [me.authenticated, me.wallet, load]);
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (TABS.some((x) => x.id === t)) setTab(t);
  }, []);
  const pickTab = (t) => {
    setTab(t);
    window.history.replaceState(null, '', t === 'create' ? '/ai' : `/ai?tab=${t}`);
  };

  if (!me.ready) return <Loader page />;
  if (!me.authenticated) return <SignInCard title="Sign in to use the AI Generator" text="Make art, build a whole NFT collection and launch it on Candybook." />;
  if (error && !data) return <p className="error">{error}</p>;
  if (!data) return <Loader page label="Opening the AI Generator" />;
  // Nothing to use yet: no tabs, just your credits and what's coming.
  if (!data.available || !data.models.length) return <AiSoon data={data} reload={load} />;

  return (
    <div className="stack ai-page">
      <div className="ai-head">
        <div className="raffle-tabs ai-tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={`raffle-tab${tab === t.id ? ' on' : ''}`} onClick={() => pickTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        <CreditsBar balance={data.account.balance} minUsd={data.minTopupUsd} onChanged={load} />
      </div>
      {tab === 'create' && <CreateTab data={data} reload={load} onCollections={() => pickTab('collections')} />}
      {tab === 'collections' && <CollectionsTab />}
      {tab === 'styles' && <StylesTab />}
      {tab === 'history' && <HistoryTab />}
    </div>
  );
}

export { money };
