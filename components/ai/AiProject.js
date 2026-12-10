'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Modal, useApi, useConfirm, useMe } from '../client';
import { SignInCard } from '../SignInGate';
import Loader from '../Loader';
import { CreditsBar, ImagePick, ModelFields, ModelList, Sparkle, Tile, WriteButton, cleanValues, money, useAiUpload, useCharge, usePoll, useWriter } from './shared';

// Building a collection with the AI Generator: settings, the NFTs, their metadata, collection art, then
// the zip and launch. The AI writer can fill in almost every text box.

const MODE_TITLE = { traits: 'Trait layers', variations: 'Prompt variations', freeform: 'Picked images', remix: 'From your images' };
const META_MSG = 'Writing metadata';
const isVar = (mode) => mode === 'variations' || mode === 'remix';
const uid = () => Math.random().toString(36).slice(2, 10);
const pct = (n) => Math.round(Number(n) * 100);

// ── shared model settings ──

function ModelSettings({ project, models, styles, config, setConfig, hide, no }) {
  const model = models.find((m) => m.id === config.model);
  const [open, setOpen] = useState(!config.model);
  const remix = project.mode === 'remix';
  // From your images: the image inputs are filled with your images, one per NFT.
  const hidden = remix && model ? [...hide, ...model.fields.filter((f) => f.type === 'image' || f.type === 'images').map((f) => f.key)] : hide;
  return (
    <div className="card stack">
      <div className="row between wrap gap-s">
        <h2 className="section-title">{no}. Model and look</h2>
        {model && (
          <button type="button" className="link-btn" onClick={() => setOpen((o) => !o)}>
            {open ? 'Hide models' : `Model: ${model.name} (change)`}
          </button>
        )}
      </div>
      {remix && !model && <p className="note small">Every NFT is an edit of one of your images, so pick a model marked “Edits images”.</p>}
      {open && (
        <ModelList
          models={models}
          value={config.model}
          filter={project.mode === 'traits' ? (m) => m.category === 'text-to-image' || m.transparent : remix ? (m) => m.takesImages : undefined}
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
          {remix && !model.takesImages && <p className="warn">This model can&apos;t take your images. Pick one marked “Edits images”.</p>}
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
          <ModelFields fields={model.fields} value={config.params ?? {}} onChange={(params) => setConfig({ ...config, params })} hide={hidden} />
        </>
      )}
    </div>
  );
}

// ── traits ──

// ── trait rules ──

/**
 * "If Hat is Crown, never Helmet": rules the picker keeps when it makes the list.
 * `traits`: [{ t, name, options: [{ v, name }] }] (layer / option ids, or slot keys / option text).
 */
function RulesEditor({ traits, rules = [], onChange }) {
  const usable = traits.filter((t) => t.options.length);
  const byT = new Map(usable.map((t) => [t.t, t]));
  const valid = rules.filter((r) => byT.get(r.if.t)?.options.some((o) => o.v === r.if.v) && byT.get(r.with.t)?.options.some((o) => o.v === r.with.v) && r.if.t !== r.with.t);
  const set = (i, patch) => onChange(valid.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const side = (i, key, t) => {
    const first = byT.get(t)?.options[0]?.v ?? '';
    set(i, { [key]: { t, v: first } });
  };
  const add = () => {
    const [a, b] = usable;
    onChange([...valid, { if: { t: a.t, v: a.options[0].v }, then: 'never', with: { t: b.t, v: b.options[0].v } }]);
  };
  const pickTrait = (value, onPick, label) => (
    <select className="input" value={value} onChange={(e) => onPick(e.target.value)} aria-label={label}>
      {usable.map((t) => (
        <option key={t.t} value={t.t}>
          {t.name}
        </option>
      ))}
    </select>
  );
  const pickOption = (t, value, onPick, label) => (
    <select className="input" value={value} onChange={(e) => onPick(e.target.value)} aria-label={label}>
      {(byT.get(t)?.options ?? []).map((o) => (
        <option key={o.v} value={o.v}>
          {o.name.length > 60 ? `${o.name.slice(0, 58)}…` : o.name}
        </option>
      ))}
    </select>
  );
  return (
    <div className="ai-rules stack gap-s">
      <div>
        <span className="label">Trait rules (optional)</span>
        <p className="note small">Keep traits that clash apart (“Crown never with Helmet”) or always pair two (“Pirate hat always with Eye patch”). Used when the list is made.</p>
      </div>
      {valid.map((r, i) => (
        <div key={i} className="ai-rule">
          <span className="ai-rule-word">If</span>
          {pickTrait(r.if.t, (t) => side(i, 'if', t), 'Trait')}
          <span className="ai-rule-word">is</span>
          {pickOption(r.if.t, r.if.v, (v) => set(i, { if: { ...r.if, v } }), 'Option')}
          <select className="input ai-rule-then" value={r.then} onChange={(e) => set(i, { then: e.target.value })} aria-label="Rule">
            <option value="never">never with</option>
            <option value="always">always with</option>
          </select>
          {pickTrait(r.with.t, (t) => side(i, 'with', t), 'Other trait')}
          {pickOption(r.with.t, r.with.v, (v) => set(i, { with: { ...r.with, v } }), 'Other option')}
          <button type="button" className="ai-x" onClick={() => onChange(valid.filter((_, k) => k !== i))} aria-label="Remove rule" title="Remove">
            ✕
          </button>
        </div>
      ))}
      {usable.length >= 2 ? (
        valid.length < 50 && (
          <button type="button" className="btn ghost small ai-self-start" onClick={add}>
            + Add a rule
          </button>
        )
      ) : (
        <p className="note small">Rules need at least two traits with options.</p>
      )}
    </div>
  );
}

/** "Use my image" for one trait option: your own art instead of an AI run. */
function OwnArt({ onPick }) {
  const upload = useAiUpload();
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  async function pick(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setError('');
    setBusy(0);
    try {
      const [up] = await upload([f], setBusy);
      onPick(up);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  }
  return (
    <>
      <label className="link-btn small">
        {busy != null ? `Uploading… ${Math.round(busy * 100)}%` : 'Use my own image'}
        <input type="file" accept="image/*" hidden onChange={pick} disabled={busy != null} />
      </label>
      {error && <span className="error small">{error}</span>}
    </>
  );
}

function TraitsEditor({ project, config, setConfig, onRedo, write, no }) {
  const layers = config.layers ?? [];
  const setLayer = (i, l) => setConfig({ ...config, layers: layers.map((x, k) => (k === i ? l : x)) });
  const move = (i, d) => {
    const n = [...layers];
    const [x] = n.splice(i, 1);
    n.splice(Math.max(0, Math.min(n.length, i + d)), 0, x);
    setConfig({ ...config, layers: n });
  };
  const live = new Map((project.config.layers ?? []).flatMap((l) => l.options.map((o) => [`${l.id}/${o.id}`, o])));
  const made = (project.config.layers ?? []).some((l) => l.options.some((o) => o.url && !o.upload));

  async function plan() {
    const r = await write('traits', { projectId: project.id, look: config.stylePrompt }, {
      title: 'Plan the layers with AI',
      text: `The AI plans the layers, every trait's prompt and how rare it is. It replaces the layers below${made ? ' (traits already made are dropped)' : ''}. Nothing is drawn until you press “Make the missing traits”.`,
      placeholder: 'chunky candy critters with hats, sunglasses and snacks',
    });
    if (!r) return;
    setConfig({
      ...config,
      stylePrompt: r.look || config.stylePrompt,
      layers: r.layers.map((l) => ({ id: uid(), name: l.name, kind: l.kind, box: l.box, options: l.options.map((o) => ({ id: uid(), name: o.name, prompt: o.prompt, weight: o.weight, upload: null })) })),
    });
  }
  async function more(i) {
    const l = layers[i];
    const r = await write('options', { projectId: project.id, target: 'layer', name: l.name, existing: l.options.map((o) => o.name).filter(Boolean), count: 6 }, {
      title: `More options for ${l.name || 'this layer'}`,
      text: 'The AI suggests new traits for this layer, with prompts and rarity. They are added at the end.',
      placeholder: 'a few rare golden ones',
    });
    if (!r) return;
    setLayer(i, { ...l, options: [...l.options, ...r.options.slice(0, Math.max(0, 60 - l.options.length)).map((o) => ({ id: uid(), name: o.name, prompt: o.prompt, weight: o.weight, upload: null }))] });
  }

  return (
    <div className="card stack">
      <div className="row between wrap gap-s">
        <h2 className="section-title">{no}. Layers</h2>
        <WriteButton onClick={plan}>Plan the layers with AI</WriteButton>
      </div>
      <p className="note small">Layers stack top to bottom: the first is the back. Each option is one trait the AI draws (or your own image); the weight sets how often it shows up.</p>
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
            // Your own image (just picked, or saved), else the AI's.
            const url = o.upload ? o.uploadUrl || (lv?.upload === o.upload ? lv.url : null) : lv && !lv.upload ? lv.url : null;
            return (
              <div key={o.id} className="ai-opt">
                <Tile url={url} pending={!o.upload && lv?.pending} error={!o.upload ? lv?.error : null} caption={o.upload ? 'Your image' : ''} />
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
                  {o.upload ? (
                    <p className="note small">{l.kind === 'overlay' ? 'Uses your image. For an overlay, use a PNG with a transparent background.' : 'Uses your image.'}</p>
                  ) : (
                    <input className="input" maxLength={1000} value={o.prompt} onChange={(e) => setOpt({ prompt: e.target.value })} placeholder={l.kind === 'background' ? 'soft pink sky with clouds' : 'a red baseball cap, front view'} aria-label="Prompt" />
                  )}
                  <div className="ai-opt-links">
                    {o.upload ? (
                      <button type="button" className="link-btn small" onClick={() => setOpt({ upload: null, uploadUrl: null })}>
                        Use AI instead
                      </button>
                    ) : (
                      <OwnArt onPick={(up) => setOpt({ upload: up.file, uploadUrl: up.url })} />
                    )}
                    {!o.upload && lv?.url && !lv.upload && !lv.pending && (
                      <button type="button" className="link-btn small" onClick={() => onRedo(`${l.id}/${o.id}`)}>
                        Redo this one
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          <div className="ai-btns">
            <button type="button" className="btn ghost small" onClick={() => setLayer(i, { ...l, options: [...l.options, { id: uid(), name: '', prompt: '', weight: 1, upload: null }] })}>
              + Add option
            </button>
            <WriteButton onClick={() => more(i)}>Suggest options</WriteButton>
          </div>
        </div>
      ))}
      {layers.length < 12 && (
        <button type="button" className="btn ghost" onClick={() => setConfig({ ...config, layers: [...layers, { id: uid(), name: `Layer ${layers.length + 1}`, kind: 'overlay', box: { x: 0, y: 0, w: 1, h: 1 }, options: [] }] })}>
          + Add layer
        </button>
      )}
      <RulesEditor
        traits={layers.map((l) => ({ t: l.id, name: l.name || 'Layer', options: l.options.map((o) => ({ v: o.id, name: o.name || 'Option' })) }))}
        rules={config.rules}
        onChange={(rules) => setConfig({ ...config, rules })}
      />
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

function SlotEditor({ slot, onChange, onRemove, onMore }) {
  const [text, setText] = useState(() => optLines(slot.options));
  async function more() {
    const added = await onMore(slot);
    if (!added?.length) return;
    const options = [...slot.options, ...added].slice(0, 60);
    setText(optLines(options));
    onChange({ ...slot, options });
  }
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
      <WriteButton onClick={more} className="ai-self-start">
        Suggest options
      </WriteButton>
    </div>
  );
}

function VariationsEditor({ project, config, setConfig, write, gen, bump, no }) {
  const slots = config.slots ?? [];
  const [key, setKey] = useState('');
  const remix = project.mode === 'remix';
  const used = [...(config.template ?? '').matchAll(/\{([a-z0-9_]+)\}/gi)].map((m) => m[1].toLowerCase());
  const missing = used.filter((k) => !slots.some((s) => s.key === k));

  async function plan() {
    const refs = config.refs ?? [];
    if (remix && !refs.length) return;
    const r = await write(remix ? 'analyze' : 'variations', { projectId: project.id, ...(remix ? { files: refs.slice(0, 8) } : {}) }, {
      title: remix ? 'Write the prompt from your images' : 'Write the template with AI',
      text: remix
        ? 'The AI looks at your images and writes what changes in each NFT, with lists of traits and how rare each one is. It replaces the template and lists below.'
        : 'The AI writes the prompt template and a list of options for each trait, with how rare each one is. It replaces the template and lists below.',
      placeholder: remix ? 'new outfits and backgrounds, keep the face the same' : 'cute candy creatures in different jobs',
    });
    if (!r) return;
    setConfig({ ...config, template: r.template, slots: r.slots, ...(remix && r.look ? { look: r.look } : {}) });
    bump();
  }
  const more = async (slot) => {
    const r = await write('options', { projectId: project.id, target: 'slot', name: slot.trait, existing: slot.options.map((o) => o.value) }, {
      title: `More options for ${slot.trait || slot.key}`,
      text: `The AI suggests new options for {${slot.key}}. They are added to the end of the list.`,
      placeholder: 'a few rare ones',
    });
    return r?.options ?? null;
  };

  return (
    <div className="card stack">
      <div className="row between wrap gap-s">
        <h2 className="section-title">
          {no}. {remix ? 'What changes in each NFT' : 'Prompt'}
        </h2>
        <WriteButton onClick={plan} disabled={remix && !(config.refs ?? []).length}>
          {remix ? 'Write it from my images' : 'Write it with AI'}
        </WriteButton>
      </div>
      <label className="field">
        <span className="label">{remix ? 'Edit prompt' : 'Template'}</span>
        <textarea className="input area" rows={3} maxLength={1500} value={config.template ?? ''} onChange={(e) => setConfig({ ...config, template: e.target.value })} />
        <span className="note small">
          {remix
            ? 'Each NFT starts from one of your images. Say what to keep and what to change; put each changing part in braces, like {outfit}. Each one becomes a trait.'
            : 'Put each changing part in braces, like {creature}. Each one becomes a trait.'}
        </span>
      </label>
      {slots.map((s, i) => (
        <SlotEditor
          key={`${s.key}-${gen}`}
          slot={s}
          onChange={(n) => setConfig({ ...config, slots: slots.map((x, k) => (k === i ? n : x)) })}
          onRemove={() => setConfig({ ...config, slots: slots.filter((_, k) => k !== i) })}
          onMore={more}
        />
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
      <RulesEditor
        traits={slots.filter((sl) => used.includes(sl.key)).map((sl) => ({ t: sl.key, name: sl.trait || sl.key, options: sl.options.map((o) => ({ v: o.value, name: o.value })) }))}
        rules={config.rules}
        onChange={(rules) => setConfig({ ...config, rules })}
      />
    </div>
  );
}

// ── from your images ──

function RefsEditor({ project, config, setConfig, write, onDetails, bump, no }) {
  const refs = config.refs ?? [];
  const urls = useMemo(() => Object.fromEntries((project.refs ?? []).map((r) => [r.file, r.url])), [project.refs]);
  async function read() {
    const r = await write('analyze', { projectId: project.id, files: refs.slice(0, 8) }, {
      title: 'Read my images with AI',
      text: 'The AI looks at your images and plans the collection: a description, a symbol, what changes in each NFT and the trait lists. You can change anything after.',
      placeholder: 'make them pirates, keep the face the same',
    });
    if (!r) return;
    setConfig({ ...config, template: r.template, slots: r.slots, look: r.look || config.look });
    bump();
    onDetails({ description: r.description, symbol: r.symbol });
  }
  return (
    <div className="card stack">
      <div className="row between wrap gap-s">
        <h2 className="section-title">{no}. Your images</h2>
        <WriteButton onClick={read} disabled={!refs.length}>
          Read my images with AI
        </WriteButton>
      </div>
      <p className="note small">Add 1 to 20 images of your character or art. Every NFT starts from one of them, so the whole collection keeps your look.</p>
      <ImagePick value={refs} onChange={(next) => setConfig({ ...config, refs: next })} multiple max={20} label="Add your images" urls={urls} />
      <div className="ai-ref-opts">
        <label className="field">
          <span className="label">Which image each NFT starts from</span>
          <select className="input" value={config.refStrategy ?? 'even'} onChange={(e) => setConfig({ ...config, refStrategy: e.target.value })}>
            <option value="even">Spread evenly across my images</option>
            <option value="random">Pick at random</option>
          </select>
        </label>
        <label className="ai-tick">
          <input type="checkbox" checked={Boolean(config.includeOriginals)} onChange={(e) => setConfig({ ...config, includeOriginals: e.target.checked })} />
          <span>Put my own images in the collection too</span>
        </label>
      </div>
      {refs.length >= 4 && (
        <p className="note small">
          Want an even closer match? <a className="link" href="/ai?tab=styles">Train a style</a> on your images, then use it with a model marked “Styles”.
        </p>
      )}
    </div>
  );
}

// ── items ──

function ItemModal({ project, item, onClose, onChanged, run, write, writerMax }) {
  const api = useApi();
  const [attrs, setAttrs] = useState(item.attributes.length ? item.attributes : [{ trait_type: '', value: '' }]);
  const [prompt, setPrompt] = useState(item.prompt ?? '');
  const [name, setName] = useState(item.customName ?? '');
  const [description, setDescription] = useState(item.description ?? '');
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState('');
  const canPrompt = isVar(project.mode) && !item.original;
  // Trait layers and template lists give exact traits; the AI only fills them in for picked images.
  const aiTraits = project.mode === 'freeform' || project.mode === 'remix' || !item.attributes.length;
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
  const save = () =>
    act({
      action: 'item',
      idx: item.idx,
      name,
      description,
      attributes: attrs.filter((a) => a.trait_type && a.value),
      ...(canPrompt ? { prompt } : {}),
    });
  async function ai() {
    setWriting(true);
    setError('');
    try {
      const r = await write('item', { projectId: project.id, idx: item.idx }, { direct: true });
      if (r.name) setName(r.name);
      if (r.description) setDescription(r.description);
      if (aiTraits && r.attributes?.length) setAttrs(r.attributes);
    } catch (e) {
      setError(e.message);
    } finally {
      setWriting(false);
    }
  }
  return (
    <Modal title={item.name} onClose={onClose} wide>
      <div className="stack">
        <div className="ai-item-art">
          <Tile url={item.url} pending={item.pending} error={item.error} />
          {item.ref && !item.original && (
            <div className="ai-item-ref">
              <span className="note small">Starts from</span>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={item.ref} alt="" />
            </div>
          )}
        </div>
        {item.url && (
          <div className="ai-write-row">
            <WriteButton onClick={ai} disabled={writing || busy}>
              {writing ? 'Writing…' : 'Write with AI'}
            </WriteButton>
            <span className="note small">
              Fills in the name, description{aiTraits ? ' and traits' : ''} below{writerMax != null ? `, up to ${money(writerMax)} from your AI credits` : ''}. Nothing is saved until you press Save.
            </span>
          </div>
        )}
        <label className="field">
          <span className="label">Name</span>
          <input className="input" maxLength={32} value={name} onChange={(e) => setName(e.target.value)} placeholder={`${project.name} #${item.idx + 1}`} />
          <span className="note small">Up to 32 characters. Leave it empty for the numbered name.</span>
        </label>
        <label className="field">
          <span className="label">Description</span>
          <textarea className="input area" rows={2} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={project.description || 'Empty: uses the collection description'} />
        </label>
        {canPrompt && (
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
          <button type="button" className="btn primary" disabled={busy || writing} onClick={async () => (await save()) && onClose()}>
            Save
          </button>
          {item.url && (
            <button type="button" className="btn ghost" disabled={busy} onClick={async () => (await act({ action: 'art', kind: 'cover', source: 'item', idx: item.idx })) && onClose()}>
              Use as cover
            </button>
          )}
          {canPrompt && !item.pending && (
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
          {(project.mode === 'freeform' || project.mode === 'remix') && (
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

function ArtPanel({ project, kind, title, hint, models, act, run, write }) {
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
        <WriteButton
          disabled={busy}
          onClick={async () => {
            const r = await write('prompt', { projectId: project.id, purpose: kind, text: prompt }, {
              title: `Write the ${title.toLowerCase()} prompt`,
              text: prompt.trim() ? 'The AI makes your prompt more detailed, in the look of your collection.' : 'The AI writes a prompt that fits your collection. Then press Generate.',
              placeholder: kind === 'banner' ? 'all the characters at a candy fair' : 'the main character, close up',
            });
            if (r?.prompt) setPrompt(r.prompt.slice(0, 1500));
          }}
        >
          Write the prompt
        </WriteButton>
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

// ── upscaling ──

function UpscaleBox({ project, act, charge, busy }) {
  const factors = project.upscaler.factors ?? [];
  const [factor, setFactor] = useState(factors[0] ?? null);
  const done = project.counts?.upscaled ?? 0;
  const made = project.counts?.made ?? 0;
  const running = project.pending?.upscale ?? 0;
  async function go() {
    try {
      const { estimate: q } = await act({ action: 'upscale-estimate', factor });
      const ok = await charge({ total: q.total, balance: q.balance, enough: q.enough }, `Upscale ${q.items.toLocaleString('en-US')} NFT${q.items === 1 ? '' : 's'}${q.factor ? ` ${q.factor}×` : ''}`);
      if (ok) await act({ action: 'upscale', factor });
    } catch {
      // shown by act
    }
  }
  return (
    <div className="ai-upscale">
      <div className="ai-upscale-text">
        <b>Upscale (optional)</b>
        <span className="note small">
          Sharper, bigger NFTs before you pack them. {running ? `Upscaling ${running.toLocaleString('en-US')}…` : `${done.toLocaleString('en-US')} of ${made.toLocaleString('en-US')} upscaled.`}
        </span>
      </div>
      <div className="ai-upscale-go">
        {factors.length > 1 && done < made && (
          <select className="input" value={factor ?? ''} onChange={(e) => setFactor(Number(e.target.value))} aria-label="How much bigger">
            {factors.map((f) => (
              <option key={f} value={f}>
                {f}× bigger
              </option>
            ))}
          </select>
        )}
        <button type="button" className="btn ghost" disabled={busy || running > 0 || done >= made} onClick={go}>
          {done >= made ? 'All upscaled' : done ? `Upscale the other ${(made - done).toLocaleString('en-US')}` : 'Upscale'}
        </button>
      </div>
    </div>
  );
}

// ── metadata ──

function Rarity({ data }) {
  if (!data.traits.length) return <p className="note small">No traits yet.</p>;
  return (
    <div className="ai-rarity">
      {data.traits.map((t) => (
        <details key={t.trait}>
          <summary>
            <b>{t.trait}</b>
            <span className="note small">
              {t.values.length} value{t.values.length === 1 ? '' : 's'}
            </span>
          </summary>
          <ul>
            {t.values.map((v) => (
              <li key={v.value}>
                <span className="ai-rarity-name">{v.value}</span>
                <span className="ai-rarity-bar" aria-hidden="true">
                  <span style={{ width: `${Math.max(2, v.pct)}%` }} />
                </span>
                <span className="note small ai-rarity-n">
                  {v.count.toLocaleString('en-US')} · {v.pct}%
                </span>
              </li>
            ))}
          </ul>
        </details>
      ))}
    </div>
  );
}

function MetaPanel({ project, no, act, charge, busy, made }) {
  const free = project.mode === 'freeform' || project.mode === 'remix';
  const [opts, setOpts] = useState({ names: true, descriptions: true, traits: free, overwrite: false });
  const [rarity, setRarity] = useState(null);
  const writing = project.status === 'RENDERING' && project.message === META_MSG;
  const otherStep = project.status === 'RENDERING' && !writing;
  const set = (k) => (e) => setOpts((o) => ({ ...o, [k]: e.target.checked }));
  async function go() {
    try {
      const { estimate: q } = await act({ action: 'meta-estimate', ...opts });
      const ok = await charge(
        { total: q.total, balance: q.balance, enough: q.enough, upTo: true },
        `Write metadata for ${q.items.toLocaleString('en-US')} NFT${q.items === 1 ? '' : 's'}`
      );
      if (ok) await act({ action: 'meta', ...opts });
    } catch {
      // shown by act
    }
  }
  async function showRarity() {
    try {
      const r = await act({ action: 'rarity' });
      setRarity(r.rarity);
    } catch {
      // shown by act
    }
  }
  return (
    <div className="card stack">
      <h2 className="section-title">{no}. Metadata</h2>
      <p className="note small">
        Every NFT is named “{project.name} #1”, “#2”… and gets the collection description, unless you give it its own. The AI can look at each NFT and write them for you. Tap an NFT above to edit one by hand.
      </p>
      <div className="ai-meta-opts">
        <label className="ai-tick">
          <input type="checkbox" checked={opts.names} onChange={set('names')} />
          <span>A unique name for each NFT</span>
        </label>
        <label className="ai-tick">
          <input type="checkbox" checked={opts.descriptions} onChange={set('descriptions')} />
          <span>A description for each NFT</span>
        </label>
        {free && (
          <label className="ai-tick">
            <input type="checkbox" checked={opts.traits} onChange={set('traits')} />
            <span>Traits from what&apos;s in each picture</span>
          </label>
        )}
        <label className="ai-tick">
          <input type="checkbox" checked={opts.overwrite} onChange={set('overwrite')} />
          <span>Rewrite ones that already have it</span>
        </label>
      </div>
      <div className="ai-btns">
        <button type="button" className="btn primary ai-write-go" disabled={busy || writing || otherStep || !made || !(opts.names || opts.descriptions || (free && opts.traits))} onClick={go}>
          <Sparkle />
          <span>{writing ? 'Writing…' : 'Write metadata with AI'}</span>
        </button>
        <button type="button" className="btn ghost" disabled={busy || !made} onClick={showRarity}>
          {rarity ? 'Refresh trait rarity' : 'See trait rarity'}
        </button>
      </div>
      {writing && (
        <div className="stack tight">
          <div className="ai-progress">
            <span style={{ width: `${project.progressTotal ? Math.round((project.progress / project.progressTotal) * 100) : 5}%` }} />
          </div>
          <p className="note small">
            Writing metadata… {project.progress.toLocaleString('en-US')} / {project.progressTotal.toLocaleString('en-US')}
          </p>
        </div>
      )}
      {!made && <p className="note small">Make some NFTs first.</p>}
      {rarity && <Rarity data={rarity} />}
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
  const writer = useWriter();
  const { loadInfo: loadWriterInfo } = writer;
  // Bumped when the AI replaces the trait lists, so their text boxes start again.
  const [gen, setGen] = useState(0);
  const bump = useCallback(() => setGen((g) => g + 1), []);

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
    loadWriterInfo();
    api('/api/ai/styles')
      .then((r) => setStyles(r.styles.filter((s) => s.status === 'READY')))
      .catch(() => undefined);
  }, [me.authenticated, me.wallet, load, loadStudio, loadWriterInfo, api]);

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

  /** The AI's name, symbol and description (from a writer result) into the form. */
  function details({ name: n, description: d, symbol: sym }) {
    if (n) setName(n.slice(0, 32));
    if (d) setDescription(d.slice(0, 1000));
    if (sym) setConfigRaw((c) => ({ ...c, symbol: sym }));
    setDirty(true);
  }

  async function writeDetails() {
    if (dirty && !(await save())) return;
    const r = await writer.write('collection', { projectId: id, name, description }, {
      title: 'Write the name, symbol and description',
      text: 'The AI looks at your collection (and its NFTs, if any are made) and writes its public details. You can edit them after.',
      placeholder: 'playful, a bit mysterious, for candy lovers',
    });
    if (r) details(r);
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
  const remix = project.mode === 'remix';
  const metaRunning = rendering && project.message === META_MSG;
  // Step numbers: (your images), model, layers / prompt, NFTs, metadata, art, launch.
  const first = remix ? 2 : 1;
  const stackNo = project.mode === 'freeform' ? 2 : first + 2;
  const originals = remix && config?.includeOriginals ? (project.refs ?? []).length : 0;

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
          <span className="row wrap gap-s">
            <WriteButton onClick={writeDetails}>Write details with AI</WriteButton>
            <button type="button" className="link-btn small" onClick={remove}>
              Delete collection
            </button>
          </span>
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
          <span className="note small">Each NFT is named “{(name || 'Name').slice(0, 24)} #1”, “#2”… unless it has its own name.</span>
        </label>
        {config && (
          <label className="field ai-symbol">
            <span className="label">Symbol (optional)</span>
            <input
              className="input mono"
              maxLength={10}
              value={config.symbol ?? ''}
              onChange={(e) => setConfig({ ...config, symbol: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })}
              placeholder="CANDY"
            />
          </label>
        )}
        <label className="field">
          <span className="label">Description (on every NFT without its own)</span>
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

      {remix && config && <RefsEditor project={project} config={config} setConfig={setConfig} write={writer.write} onDetails={details} bump={bump} no={1} />}
      {project.mode !== 'freeform' && config && <ModelSettings project={project} models={models} styles={styles} config={config} setConfig={setConfig} hide={hide} no={first} />}
      {project.mode === 'traits' && config && <TraitsEditor project={project} config={config} setConfig={setConfig} onRedo={(ref) => run({ only: ref }, 'Redo this trait')} write={writer.write} no={first + 1} />}
      {isVar(project.mode) && config && <VariationsEditor project={project} config={config} setConfig={setConfig} write={writer.write} gen={gen} bump={bump} no={first + 1} />}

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
        {isVar(project.mode) && (
          <>
            <div className="ai-size-row">
              <label className="field">
                <span className="label">{remix ? 'How many new NFTs' : 'How many NFTs'}</span>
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
            {originals > 0 && <p className="note small">Your {originals} own image{originals === 1 ? '' : 's'} go first in the collection, before the new ones, when you make the list.</p>}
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
        {rendering && !metaRunning && (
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
              {made.toLocaleString('en-US')} of {total.toLocaleString('en-US')} made. Tap one to edit its name, description and traits{isVar(project.mode) ? ', re-roll it' : ''} or use it as the cover.
            </p>
            <div className="ai-grid small">
              {items.slice(0, 600).map((it) => (
                <Tile key={it.idx} url={it.url} pending={it.pending || (rendering && !metaRunning && !it.url)} error={it.error} caption={it.name} onClick={() => setItem(it)}>
                  {it.upscaling ? <span className="ai-tile-badge">Upscaling…</span> : it.upscaled ? <span className="ai-tile-badge">HD</span> : null}
                </Tile>
              ))}
            </div>
            {total > items.length && <p className="note small">Showing the first {items.length}. All {total.toLocaleString('en-US')} go in the zip.</p>}
          </>
        )}
        {project.upscaler && made > 0 && <UpscaleBox project={project} act={act} charge={charge} busy={busy || rendering} />}
      </div>

      <MetaPanel project={project} no={stackNo + 1} act={act} charge={charge} busy={busy} made={made > 0} />

      <div className="card stack">
        <h2 className="section-title">{stackNo + 2}. Collection art</h2>
        <ArtPanel project={project} kind="cover" title="Cover" hint="The collection image. Tap an NFT above and choose “Use as cover”, generate one, or upload." models={models} act={(b) => act(b).catch(() => undefined)} run={runArt} write={writer.write} />
        <ArtPanel project={project} kind="banner" title="Banner" hint="Optional: the wide image at the top of your collection page." models={models} act={(b) => act(b).catch(() => undefined)} run={runArt} write={writer.write} />
        <ArtPanel project={project} kind="hidden" title="Hidden image" hint="Optional: what buyers see before the reveal, for a hidden mint." models={models} act={(b) => act(b).catch(() => undefined)} run={runArt} write={writer.write} />
      </div>

      <div className="card stack ai-launch">
        <h2 className="section-title">{stackNo + 3}. Launch</h2>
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
            <p className="note">Pack every NFT, its metadata (a JSON file each, plus one spreadsheet of them all) and the art into one zip, the same format as a normal upload.</p>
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
          write={writer.write}
          writerMax={writer.info?.max}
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
      {writer.ui}
    </div>
  );
}
