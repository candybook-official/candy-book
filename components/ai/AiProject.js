'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Modal, useApi, useConfirm, useMe } from '../client';
import { SignInCard } from '../SignInGate';
import Loader from '../Loader';
import { CreditsBar, ModelFields, ModelList, Tile, cleanValues, useAiUpload, useCharge, usePoll } from './shared';

// Building a collection with the AI Generator: settings, the NFTs, collection art, then the zip and launch.

const MODE_TITLE = { traits: 'Trait layers', variations: 'Prompt variations', freeform: 'Picked images' };
const uid = () => Math.random().toString(36).slice(2, 10);
const pct = (n) => Math.round(Number(n) * 100);

// ── shared model settings ──

function ModelSettings({ project, models, styles, config, setConfig, hide }) {
  const model = models.find((m) => m.id === config.model);
  const [open, setOpen] = useState(!config.model);
  return (
    <div className="card stack">
      <div className="row between wrap gap-s">
        <h2 className="section-title">1. Model and look</h2>
        {model && (
          <button type="button" className="link-btn" onClick={() => setOpen((o) => !o)}>
            {open ? 'Hide models' : `Model: ${model.name} (change)`}
          </button>
        )}
      </div>
      {open && (
        <ModelList
          models={models}
          value={config.model}
          filter={project.mode === 'traits' ? (m) => m.category === 'text-to-image' || m.transparent : undefined}
          onPick={(m) => {
            setConfig({ ...config, model: m.id, params: {}, style: m.takesLoras ? config.style : null });
            setOpen(false);
          }}
        />
      )}
      {model && (
        <>
          <p className="note small">
            {model.price} per run{project.mode === 'traits' && !model.transparent ? '. Overlay layers get their background removed automatically.' : '.'}
          </p>
          {model.takesLoras && styles.length > 0 && (
            <label className="field">
              <span className="label">Your style</span>
              <select className="input" value={config.style ?? ''} onChange={(e) => setConfig({ ...config, style: e.target.value || null })}>
                <option value="">None</option>
                {styles.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <ModelFields fields={model.fields} value={config.params ?? {}} onChange={(params) => setConfig({ ...config, params })} hide={hide} />
        </>
      )}
    </div>
  );
}

// ── traits ──

function TraitsEditor({ project, config, setConfig, onRedo }) {
  const layers = config.layers ?? [];
  const setLayer = (i, l) => setConfig({ ...config, layers: layers.map((x, k) => (k === i ? l : x)) });
  const move = (i, d) => {
    const n = [...layers];
    const [x] = n.splice(i, 1);
    n.splice(Math.max(0, Math.min(n.length, i + d)), 0, x);
    setConfig({ ...config, layers: n });
  };
  const live = new Map((project.config.layers ?? []).flatMap((l) => l.options.map((o) => [`${l.id}/${o.id}`, o])));
  return (
    <div className="card stack">
      <h2 className="section-title">2. Layers</h2>
      <p className="note small">Layers stack top to bottom: the first is the back. Each option is one trait the AI draws; the weight sets how often it shows up.</p>
      <div className="ai-look">
        <label className="field">
          <span className="label">Look (added to every layer prompt)</span>
          <input className="input" maxLength={600} value={config.stylePrompt ?? ''} onChange={(e) => setConfig({ ...config, stylePrompt: e.target.value })} placeholder="cute chunky cartoon, thick outlines, flat colors" />
        </label>
        <label className="field">
          <span className="label">NFT size</span>
          <select className="input" value={config.canvas ?? 1024} onChange={(e) => setConfig({ ...config, canvas: Number(e.target.value) })}>
            {[512, 768, 1024, 1536, 2048].map((n) => (
              <option key={n} value={n}>
                {n} × {n}
              </option>
            ))}
          </select>
        </label>
      </div>
      {layers.map((l, i) => (
        <div key={l.id} className="ai-layer stack gap-s">
          <div className="ai-layer-head">
            <input className="input" maxLength={40} value={l.name} onChange={(e) => setLayer(i, { ...l, name: e.target.value })} aria-label="Layer name" />
            <select className="input" value={l.kind} onChange={(e) => setLayer(i, { ...l, kind: e.target.value })} aria-label="Layer type">
              <option value="background">Background (fills the NFT)</option>
              <option value="overlay">Overlay (transparent)</option>
            </select>
            <span className="ai-layer-tools">
              <button type="button" className="btn ghost small" onClick={() => move(i, -1)} disabled={!i} aria-label="Move back">
                ↑
              </button>
              <button type="button" className="btn ghost small" onClick={() => move(i, 1)} disabled={i === layers.length - 1} aria-label="Move forward">
                ↓
              </button>
              <button type="button" className="btn ghost small" onClick={() => setConfig({ ...config, layers: layers.filter((_, k) => k !== i) })}>
                Remove
              </button>
            </span>
          </div>
          {l.kind === 'overlay' && (
            <div className="field">
              <span className="label">Where it sits (% of the NFT)</span>
              <div className="ai-box">
                {[
                  ['x', 'Left'],
                  ['y', 'Top'],
                  ['w', 'Width'],
                  ['h', 'Height'],
                ].map(([k, name]) => (
                  <label key={k} className="ai-box-cell">
                    <span>{name}</span>
                    <input
                      className="input"
                      inputMode="numeric"
                      value={pct(l.box?.[k] ?? (k === 'w' || k === 'h' ? 1 : 0))}
                      onChange={(e) => setLayer(i, { ...l, box: { ...l.box, [k]: Math.min(100, Number(e.target.value.replace(/\D/g, '') || 0)) / 100 } })}
                    />
                  </label>
                ))}
              </div>
            </div>
          )}
          {l.options.map((o, k) => {
            const lv = live.get(`${l.id}/${o.id}`);
            const setOpt = (patch) => setLayer(i, { ...l, options: l.options.map((x, m) => (m === k ? { ...x, ...patch } : x)) });
            return (
              <div key={o.id} className="ai-opt">
                <Tile url={lv?.url} pending={lv?.pending} error={lv?.error} />
                <div className="stack tight">
                  <div className="ai-row-inputs">
                    <input className="input" maxLength={40} value={o.name} onChange={(e) => setOpt({ name: e.target.value })} placeholder="Trait name" aria-label="Trait name" />
                    <label className="ai-weight" title="How often it shows up, compared with the other options">
                      <span>Weight</span>
                      <input className="input" inputMode="decimal" value={o.weight} onChange={(e) => setOpt({ weight: e.target.value.replace(/[^0-9.]/g, '') })} />
                    </label>
                    <button type="button" className="ai-x" onClick={() => setLayer(i, { ...l, options: l.options.filter((_, m) => m !== k) })} aria-label={`Remove ${o.name || 'option'}`} title="Remove">
                      ✕
                    </button>
                  </div>
                  <input className="input" maxLength={1000} value={o.prompt} onChange={(e) => setOpt({ prompt: e.target.value })} placeholder={l.kind === 'background' ? 'soft pink sky with clouds' : 'a red baseball cap, front view'} aria-label="Prompt" />
                  {lv?.url && !lv.pending && (
                    <button type="button" className="link-btn small" style={{ alignSelf: 'flex-start' }} onClick={() => onRedo(`${l.id}/${o.id}`)}>
                      Redo this one
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          <button type="button" className="btn ghost small" onClick={() => setLayer(i, { ...l, options: [...l.options, { id: uid(), name: '', prompt: '', weight: 1 }] })}>
            + Add option
          </button>
        </div>
      ))}
      {layers.length < 12 && (
        <button type="button" className="btn ghost" onClick={() => setConfig({ ...config, layers: [...layers, { id: uid(), name: `Layer ${layers.length + 1}`, kind: 'overlay', box: { x: 0, y: 0, w: 1, h: 1 }, options: [] }] })}>
          + Add layer
        </button>
      )}
    </div>
  );
}

// ── variations ──

const optLines = (opts) => opts.map((o) => (Number(o.weight) !== 1 ? `${o.value} *${o.weight}` : o.value)).join('\n');
const parseLines = (text) =>
  text
    .split('\n')
    .map((line) => {
      const m = /^(.*?)(?:\s*\*\s*([0-9.]+))?\s*$/.exec(line);
      return { value: (m?.[1] ?? '').trim(), weight: m?.[2] ? Number(m[2]) : 1 };
    })
    .filter((o) => o.value);

function SlotEditor({ slot, onChange, onRemove }) {
  const [text, setText] = useState(() => optLines(slot.options));
  return (
    <div className="ai-layer stack gap-s">
      <div className="ai-slot-head">
        <span className="pill-s mono">{`{${slot.key}}`}</span>
        <input className="input" maxLength={40} value={slot.trait} onChange={(e) => onChange({ ...slot, trait: e.target.value })} aria-label="Trait name" placeholder="Trait name" />
        <button type="button" className="ai-x" onClick={onRemove} aria-label={`Remove ${slot.trait}`} title="Remove">
          ✕
        </button>
      </div>
      <textarea
        className="input area"
        rows={4}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onChange({ ...slot, options: parseLines(e.target.value) });
        }}
        placeholder={'one option per line\nadd *3 to make one 3× as common'}
        aria-label={`${slot.trait} options`}
      />
    </div>
  );
}

function VariationsEditor({ config, setConfig }) {
  const slots = config.slots ?? [];
  const [key, setKey] = useState('');
  const used = [...(config.template ?? '').matchAll(/\{([a-z0-9_]+)\}/gi)].map((m) => m[1].toLowerCase());
  const missing = used.filter((k) => !slots.some((s) => s.key === k));
  return (
    <div className="card stack">
      <h2 className="section-title">2. Prompt</h2>
      <label className="field">
        <span className="label">Template</span>
        <textarea className="input area" rows={3} maxLength={1500} value={config.template ?? ''} onChange={(e) => setConfig({ ...config, template: e.target.value })} />
        <span className="note small">Put each changing part in braces, like {'{creature}'}. Each one becomes a trait.</span>
      </label>
      {slots.map((s, i) => (
        <SlotEditor key={s.key} slot={s} onChange={(n) => setConfig({ ...config, slots: slots.map((x, k) => (k === i ? n : x)) })} onRemove={() => setConfig({ ...config, slots: slots.filter((_, k) => k !== i) })} />
      ))}
      {missing.map((k) => (
        <button key={k} type="button" className="btn ghost small" onClick={() => setConfig({ ...config, slots: [...slots, { key: k, trait: k[0].toUpperCase() + k.slice(1).replace(/_/g, ' '), options: [] }] })}>
          + Add the list for {`{${k}}`}
        </button>
      ))}
      {slots.length < 10 && (
        <div className="ai-add-slot">
          <input className="input mono" value={key} onChange={(e) => setKey(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))} placeholder="new_slot" aria-label="New slot" />
          <button
            type="button"
            className="btn ghost small"
            disabled={!key || slots.some((s) => s.key === key)}
            onClick={() => {
              setConfig({ ...config, template: `${config.template ?? ''}${config.template?.includes(`{${key}}`) ? '' : `, {${key}}`}`, slots: [...slots, { key, trait: key, options: [] }] });
              setKey('');
            }}
          >
            + Add slot
          </button>
        </div>
      )}
    </div>
  );
}

// ── items ──

function ItemModal({ project, item, onClose, onChanged, run }) {
  const api = useApi();
  const [attrs, setAttrs] = useState(item.attributes.length ? item.attributes : [{ trait_type: '', value: '' }]);
  const [prompt, setPrompt] = useState(item.prompt ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const act = async (body) => {
    setBusy(true);
    setError('');
    try {
      const r = await api(`/api/ai/projects/${project.id}/action`, { method: 'POST', body });
      onChanged(r.project);
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const save = () => act({ action: 'item', idx: item.idx, attributes: attrs.filter((a) => a.trait_type && a.value), ...(project.mode === 'variations' ? { prompt } : {}) });
  return (
    <Modal title={item.name} onClose={onClose} wide>
      <div className="stack">
        <div style={{ maxWidth: 360, width: '100%', alignSelf: 'center' }}>
          <Tile url={item.url} pending={item.pending} error={item.error} />
        </div>
        {project.mode === 'variations' && (
          <label className="field">
            <span className="label">Prompt</span>
            <textarea className="input area" rows={3} maxLength={2000} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
          </label>
        )}
        <div className="field">
          <span className="label">Traits</span>
          {attrs.map((a, i) => (
            <div key={i} className="ai-attr">
              <input className="input" maxLength={64} placeholder="Trait" value={a.trait_type} onChange={(e) => setAttrs(attrs.map((x, k) => (k === i ? { ...x, trait_type: e.target.value } : x)))} />
              <input className="input" maxLength={64} placeholder="Value" value={a.value} onChange={(e) => setAttrs(attrs.map((x, k) => (k === i ? { ...x, value: e.target.value } : x)))} />
              <button type="button" className="ai-x" onClick={() => setAttrs(attrs.filter((_, k) => k !== i))} aria-label="Remove trait" title="Remove">
                ✕
              </button>
            </div>
          ))}
          {attrs.length < 30 && (
            <button type="button" className="link-btn small" style={{ alignSelf: 'flex-start' }} onClick={() => setAttrs([...attrs, { trait_type: '', value: '' }])}>
              + Add trait
            </button>
          )}
        </div>
        {error && <p className="error">{error}</p>}
        <div className="ai-btns">
          <button type="button" className="btn primary" disabled={busy} onClick={async () => (await save()) && onClose()}>
            Save
          </button>
          {item.url && (
            <button type="button" className="btn ghost" disabled={busy} onClick={async () => (await act({ action: 'art', kind: 'cover', source: 'item', idx: item.idx })) && onClose()}>
              Use as cover
            </button>
          )}
          {project.mode === 'variations' && !item.pending && (
            <button
              type="button"
              className="btn ghost"
              disabled={busy}
              onClick={async () => {
                if (prompt !== item.prompt && !(await save())) return;
                if (await run({ only: item.idx }, 'Re-roll this NFT')) onClose();
              }}
            >
              Re-roll
            </button>
          )}
          {project.mode === 'freeform' && (
            <button type="button" className="btn ghost danger" disabled={busy} onClick={async () => (await act({ action: 'remove', idx: item.idx })) && onClose()}>
              Remove
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}

function PickHistory({ onPick, onClose }) {
  const api = useApi();
  const [jobs, setJobs] = useState(null);
  const [picked, setPicked] = useState(new Set());
  useEffect(() => {
    api('/api/ai/jobs?page=1')
      .then((r) => setJobs(r.jobs.filter((j) => j.images.length)))
      .catch(() => setJobs([]));
  }, [api]);
  return (
    <Modal title="Pick images you made" onClose={onClose} wide>
      <div className="stack">
        {!jobs ? (
          <Loader />
        ) : jobs.length ? (
          <div className="ai-grid small">
            {jobs.flatMap((j) =>
              j.images.map((im) => (
                <Tile
                  key={im.file}
                  url={im.url}
                  picked={picked.has(im.file)}
                  onClick={() =>
                    setPicked((s) => {
                      const n = new Set(s);
                      if (n.has(im.file)) n.delete(im.file);
                      else n.add(im.file);
                      return n;
                    })
                  }
                />
              ))
            )}
          </div>
        ) : (
          <p className="note">Nothing yet. Make some images on the Create tab first.</p>
        )}
        <div className="ai-sticky">
          <button type="button" className="btn primary" disabled={!picked.size} onClick={() => onPick([...picked])}>
            {picked.size ? `Add ${picked.size} to the collection` : 'Tap images to pick them'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ── collection art ──

function ArtPanel({ project, kind, title, hint, models, act, run }) {
  const upload = useAiUpload();
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const cur = project[kind];
  const pending = project.pending?.[kind];
  const sources = { cover: [], banner: ['collage'], hidden: ['blur', 'none'] }[kind];
  const label = { collage: 'Collage (free)', blur: 'Blurred cover (free)', none: 'None' };
  async function file(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setBusy(true);
    try {
      const [up] = await upload([f]);
      await act({ action: 'art', kind, source: 'file', file: up.file });
    } catch {
      // shown by act
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="ai-layer stack gap-s">
      <h3 className="section-title" style={{ fontSize: 18 }}>
        {title}
      </h3>
      <p className="note small">{hint}</p>
      {cur ? (
        kind === 'banner' ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="ai-banner-art" src={cur.url} alt="" />
        ) : (
          <div className="ai-art-thumb">
            <Tile url={cur.url} />
          </div>
        )
      ) : pending ? (
        <div className="ai-art-thumb">
          <Tile pending />
        </div>
      ) : null}
      <div className="ai-gen-row">
        <input className="input" maxLength={1500} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={kind === 'banner' ? 'wide candy landscape with your characters' : 'describe it'} aria-label={`${title} prompt`} />
        <button
          type="button"
          className="btn ghost small"
          disabled={!prompt.trim() || busy || !models.length}
          onClick={async () => {
            setBusy(true);
            await run({ kind, prompt }, `Generate the ${title.toLowerCase()}`).finally(() => setBusy(false));
          }}
        >
          Generate
        </button>
      </div>
      <div className="ai-btn-grid">
        {sources.map((s) => (
          <button key={s} type="button" className="btn ghost small" disabled={busy} onClick={() => act({ action: 'art', kind, source: s })}>
            {label[s]}
          </button>
        ))}
        <label className="btn ghost small">
          Upload
          <input type="file" accept="image/*" hidden onChange={file} />
        </label>
      </div>
    </div>
  );
}

// ── page ──

export default function AiProject({ id }) {
  const me = useMe();
  const api = useApi();
  const router = useRouter();
  const [project, setProject] = useState(null);
  const [config, setConfigRaw] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [studio, setStudio] = useState(null);
  const [styles, setStyles] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [size, setSize] = useState('');
  const [item, setItem] = useState(null);
  const [picking, setPicking] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [charge, chargeUi] = useCharge();
  const [confirm, confirmUi] = useConfirm();
  const upload = useAiUpload();
  const [upBusy, setUpBusy] = useState(null);

  const take = useCallback((p, { keepConfig = false } = {}) => {
    setProject(p);
    if (!keepConfig) {
      setConfigRaw(p.config);
      setDirty(false);
    }
  }, []);

  const load = useCallback(
    async (opts) => {
      try {
        const r = await api(`/api/ai/projects/${id}`);
        take(r.project, opts);
        return r.project;
      } catch (e) {
        setError(e.message);
        return null;
      }
    },
    [api, id, take]
  );
  const loadStudio = useCallback(() => api('/api/ai/studio').then(setStudio).catch(() => undefined), [api]);

  useEffect(() => {
    if (!me.authenticated || !me.wallet) return;
    load().then((p) => {
      if (p) {
        setName(p.name);
        setDescription(p.description);
        setSize(p.size ? String(p.size) : '');
      }
    });
    loadStudio();
    api('/api/ai/styles')
      .then((r) => setStyles(r.styles.filter((s) => s.status === 'READY')))
      .catch(() => undefined);
  }, [me.authenticated, me.wallet, load, loadStudio, api]);

  const working = Boolean(project && (project.status === 'RENDERING' || Object.keys(project.pending ?? {}).length));
  usePoll(() => load({ keepConfig: dirty }), 3000, working);
  // Credits change when runs finish or fail.
  usePoll(loadStudio, 15000, working);

  const setConfig = (c) => {
    setConfigRaw(c);
    setDirty(true);
  };

  const act = useCallback(
    async (body) => {
      setBusy(true);
      setError('');
      try {
        const r = await api(`/api/ai/projects/${id}/action`, { method: 'POST', body });
        if (r.project) take(r.project, { keepConfig: dirty });
        return r;
      } catch (e) {
        setError(e.message);
        throw e;
      } finally {
        setBusy(false);
      }
    },
    [api, id, take, dirty]
  );

  async function save() {
    setBusy(true);
    setError('');
    try {
      const body = { name, description };
      if (config) body.config = { ...config, params: cleanValues(config.params) };
      const r = await api(`/api/ai/projects/${id}`, { method: 'PATCH', body });
      take(r.project);
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** Price the runs, ask, then queue them. */
  async function run(extra, what) {
    if (dirty && !(await save())) return false;
    try {
      const r = await api(`/api/ai/projects/${id}/action`, { method: 'POST', body: { action: 'estimate', ...extra } });
      const q = r.estimate;
      const text = `${what}: ${q.runs} AI run${q.runs === 1 ? '' : 's'}${q.cutouts ? ` and ${q.cutouts} background removal${q.cutouts === 1 ? '' : 's'}` : ''}`;
      if (!(await charge({ total: q.total, balance: q.balance, enough: q.enough }, text))) return false;
      await act({ action: 'generate', ...extra });
      loadStudio();
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    }
  }

  async function runArt({ kind, prompt }, what) {
    try {
      if (dirty && !(await save())) return false;
      const q = await api(`/api/ai/projects/${id}/action`, { method: 'POST', body: { action: 'art', kind, source: 'generate', prompt, quote: true } });
      if (!(await charge(q.quote, what))) return false;
      await act({ action: 'art', kind, source: 'generate', prompt });
      loadStudio();
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    }
  }

  async function freeformUpload(e) {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    if (!files.length) return;
    setUpBusy(0);
    setError('');
    try {
      const got = await upload(files, setUpBusy);
      await act({ action: 'add', files: got.map((g) => g.file) });
    } catch (err) {
      setError(err.message);
    } finally {
      setUpBusy(null);
    }
  }

  async function remove() {
    if (!(await confirm({ title: 'Delete this collection?', text: 'Its NFTs, art and zip are deleted. Credits already used are not returned.', ok: 'Delete', danger: true }))) return;
    try {
      await api(`/api/ai/projects/${id}`, { method: 'DELETE' });
      router.push('/ai?tab=collections');
    } catch (e) {
      setError(e.message);
    }
  }

  const models = studio?.models ?? [];
  const items = project?.items ?? [];
  const missingTraits = useMemo(() => (project?.config.layers ?? []).some((l) => l.options.some((o) => !o.url)), [project]);
  const total = project?.counts?.total ?? items.length;
  const made = project?.counts?.made ?? items.filter((i) => i.url).length;
  const toMake = Math.max(0, total - made - (project?.pending?.item ?? 0));

  if (!me.ready) return <Loader page />;
  if (!me.authenticated) return <SignInCard title="Sign in to open this collection" text="Your AI collections are private to you." />;
  if (!project) return error ? <p className="error">{error}</p> : <Loader page label="Opening your collection" />;

  const hide = ['prompt', 'num_images', ...(project.mode === 'traits' ? ['background', 'transparent_background'] : [])];
  const rendering = project.status === 'RENDERING';
  const stackNo = project.mode === 'freeform' ? 2 : 3;

  return (
    <div className="stack ai-page">
      <div className="ai-head">
        <a className="link" href="/ai?tab=collections">
          ← AI collections
        </a>
        {studio && <CreditsBar balance={studio.account.balance} minUsd={studio.minTopupUsd} onChanged={loadStudio} />}
      </div>

      <div className="card stack">
        <div className="row between wrap gap-s">
          <span className="pill-s">{MODE_TITLE[project.mode]}</span>
          <button type="button" className="link-btn small" onClick={remove}>
            Delete collection
          </button>
        </div>
        <label className="field">
          <span className="label">Collection name</span>
          <input
            className="input"
            maxLength={32}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setDirty(true);
            }}
          />
          <span className="note small">Each NFT is named “{(name || 'Name').slice(0, 24)} #1”, “#2”…</span>
        </label>
        <label className="field">
          <span className="label">Description (on every NFT)</span>
          <textarea
            className="input area"
            rows={2}
            maxLength={1000}
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
              setDirty(true);
            }}
          />
        </label>
      </div>

      {project.mode !== 'freeform' && config && <ModelSettings project={project} models={models} styles={styles} config={config} setConfig={setConfig} hide={hide} />}
      {project.mode === 'traits' && config && <TraitsEditor project={project} config={config} setConfig={setConfig} onRedo={(ref) => run({ only: ref }, 'Redo this trait')} />}
      {project.mode === 'variations' && config && <VariationsEditor config={config} setConfig={setConfig} />}

      {/* Stays at the bottom of the screen while there are unsaved changes. */}
      {dirty && (
        <div className="ai-savebar">
          <span className="note small">Unsaved changes</span>
          <button type="button" className="btn primary" disabled={busy} onClick={save}>
            {busy ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      )}
      {error && <p className="error">{error}</p>}

      <div className="card stack">
        <h2 className="section-title">{stackNo}. Your NFTs</h2>
        {project.mode === 'traits' && (
          <>
            <button type="button" className="btn primary" disabled={busy || rendering || !missingTraits} onClick={() => run({}, 'Make the trait layers')}>
              {missingTraits ? 'Make the missing traits' : 'Every trait is made'}
            </button>
            <div className="ai-size-row">
              <label className="field">
                <span className="label">How many NFTs</span>
                <input className="input" inputMode="numeric" value={size} onChange={(e) => setSize(e.target.value.replace(/\D/g, ''))} placeholder="1000" />
              </label>
              <button type="button" className="btn primary" disabled={busy || rendering || missingTraits || !Number(size)} onClick={() => act({ action: 'render', size: Number(size) }).catch(() => undefined)}>
                Stack them (free)
              </button>
            </div>
            <p className="note small">Every NFT gets a different mix of traits, picked by weight.</p>
          </>
        )}
        {project.mode === 'variations' && (
          <>
            <div className="ai-size-row">
              <label className="field">
                <span className="label">How many NFTs</span>
                <input className="input" inputMode="numeric" value={size} onChange={(e) => setSize(e.target.value.replace(/\D/g, ''))} placeholder="100" />
              </label>
              <button
                type="button"
                className="btn ghost"
                disabled={busy || !Number(size)}
                onClick={async () => {
                  if (dirty && !(await save())) return;
                  if (made > 0 && !(await confirm({ title: 'Start the list again?', text: 'The NFTs made so far are replaced by a new list.', ok: 'Start again', danger: true }))) return;
                  act({ action: 'plan', size: Number(size) }).catch(() => undefined);
                }}
              >
                {items.length ? 'Make a new list' : 'Make the list (free)'}
              </button>
            </div>
            {items.length > 0 && (
              <button type="button" className="btn primary" disabled={busy || !toMake} onClick={() => run({}, 'Make the NFTs')}>
                {toMake ? `Make ${toMake.toLocaleString('en-US')} NFT${toMake === 1 ? '' : 's'}` : 'All made or on their way'}
              </button>
            )}
          </>
        )}
        {project.mode === 'freeform' && (
          <div className="ai-btns">
            <button type="button" className="btn primary" onClick={() => setPicking(true)}>
              Pick images you made
            </button>
            <label className="btn ghost">
              {upBusy != null ? `Uploading… ${Math.round(upBusy * 100)}%` : 'Upload images'}
              <input type="file" accept="image/*" multiple hidden onChange={freeformUpload} disabled={upBusy != null} />
            </label>
          </div>
        )}
        {rendering && (
          <div className="stack tight">
            <div className="ai-progress">
              <span style={{ width: `${project.progressTotal ? Math.round((project.progress / project.progressTotal) * 100) : 5}%` }} />
            </div>
            <p className="note small">
              {project.message}… {project.progress.toLocaleString('en-US')} / {project.progressTotal.toLocaleString('en-US')}
            </p>
          </div>
        )}
        {project.status === 'FAILED' && project.message && <p className="error">{project.message}</p>}
        {items.length > 0 && (
          <>
            <p className="note small">
              {made.toLocaleString('en-US')} of {total.toLocaleString('en-US')} made. Tap one to edit its traits{project.mode === 'variations' ? ', re-roll it' : ''} or use it as the cover.
            </p>
            <div className="ai-grid small">
              {items.slice(0, 600).map((it) => (
                <Tile key={it.idx} url={it.url} pending={it.pending || (rendering && !it.url)} error={it.error} caption={it.name} onClick={() => setItem(it)} />
              ))}
            </div>
            {total > items.length && <p className="note small">Showing the first {items.length}. All {total.toLocaleString('en-US')} go in the zip.</p>}
          </>
        )}
      </div>

      <div className="card stack">
        <h2 className="section-title">{stackNo + 1}. Collection art</h2>
        <ArtPanel project={project} kind="cover" title="Cover" hint="The collection image. Tap an NFT above and choose “Use as cover”, generate one, or upload." models={models} act={(b) => act(b).catch(() => undefined)} run={runArt} />
        <ArtPanel project={project} kind="banner" title="Banner" hint="Optional: the wide image at the top of your collection page." models={models} act={(b) => act(b).catch(() => undefined)} run={runArt} />
        <ArtPanel project={project} kind="hidden" title="Hidden image" hint="Optional: what buyers see before the reveal, for a hidden mint." models={models} act={(b) => act(b).catch(() => undefined)} run={runArt} />
      </div>

      <div className="card stack ai-launch">
        <h2 className="section-title">{stackNo + 2}. Launch</h2>
        {project.zip ? (
          <>
            <p className="note">Your collection is packed and ready. Launch it on Candybook now, or download the zip.</p>
            <div className="ai-btns">
              <a className="btn primary" href={`/create?ai=${project.id}`} data-umami-event="ai-launch-click">
                Launch this collection
              </a>
              <a className="btn ghost" href={project.zip.url}>
                Download zip
              </a>
            </div>
            {project.launchedCollectionId && <p className="note small">Already added to one of your collections.</p>}
          </>
        ) : (
          <>
            <p className="note">Pack every NFT, its metadata and the art into one zip, the same format as a normal upload.</p>
            <button type="button" className="btn primary" disabled={busy || rendering || !items.length || !made || !project.cover} onClick={() => act({ action: 'zip' }).catch(() => undefined)}>
              {rendering && project.message === 'Packing the zip' ? 'Packing…' : 'Pack the collection'}
            </button>
            {!project.cover && items.length > 0 && <p className="note small">Set a cover first.</p>}
          </>
        )}
      </div>

      {item && (
        <ItemModal
          project={project}
          item={item}
          onClose={() => setItem(null)}
          onChanged={(p) => take(p, { keepConfig: dirty })}
          run={run}
        />
      )}
      {picking && (
        <PickHistory
          onClose={() => setPicking(false)}
          onPick={async (files) => {
            setPicking(false);
            await act({ action: 'add', files }).catch(() => undefined);
          }}
        />
      )}
      {chargeUi}
      {confirmUi}
    </div>
  );
}
