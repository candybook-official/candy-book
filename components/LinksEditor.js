'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MAX_LINKS } from '../lib/collection-rules.mjs';
import { BRAND_ICONS, brandFor } from '../lib/brand-icons.mjs';
import BrandIcon from './BrandIcon';

/*
 * Rows of "icon + title + link". Pasting a known site's link (discord.gg, t.me, youtube.com…) picks its
 * icon automatically; the creator can pick any icon, or none and use a title instead.
 * `err(key)` returns the message for links.i.label / links.i.url.
 */

/*
 * The icon list opens on top of the page (rendered into <body>, fixed to the screen), so the card it
 * sits in can't clip it: the dashboard lays its cards out in CSS columns, which cut off anything that
 * sticks out of a card. It opens below the button, or above when there's no room below.
 */
function IconPicker({ value, onPick }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const box = useRef(null);
  const pop = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => box.current && !box.current.contains(e.target) && !pop.current?.contains(e.target) && setOpen(false);
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const btn = box.current?.getBoundingClientRect();
      if (!btn) return;
      const h = pop.current?.offsetHeight ?? 0;
      const w = pop.current?.offsetWidth ?? 296;
      const below = btn.bottom + 8;
      const top = below + h > window.innerHeight - 8 && btn.top - 8 - h > 8 ? btn.top - 8 - h : below;
      const left = Math.max(8, Math.min(btn.left, window.innerWidth - w - 8));
      setPos({ top, left });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);
  return (
    <div className="icon-picker" ref={box}>
      <button type="button" className={`icon-pick-btn${value ? ' on' : ''}`} onClick={() => setOpen((o) => !o)} aria-haspopup="true" aria-expanded={open} title={value ? 'Change icon' : 'Pick an icon'}>
        {value ? <BrandIcon id={value} size={18} /> : <span className="icon-pick-none">Aa</span>}
      </button>
      {open &&
        createPortal(
          <div ref={pop} className="icon-pop" role="menu" style={pos ? { top: pos.top, left: pos.left } : { visibility: 'hidden', top: 0, left: 0 }}>
            <button
              type="button"
              className={`icon-opt text${!value ? ' on' : ''}`}
              onClick={() => {
                onPick(null);
                setOpen(false);
              }}
              title="No icon (show the title)"
            >
              Aa
            </button>
            {BRAND_ICONS.map((b) => (
              <button
                key={b.id}
                type="button"
                className={`icon-opt${value === b.id ? ' on' : ''}`}
                onClick={() => {
                  onPick(b.id);
                  setOpen(false);
                }}
                title={b.title}
                aria-label={b.title}
              >
                <BrandIcon id={b.id} size={18} />
              </button>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}

export default function LinksEditor({ links, onChange, err, touch }) {
  // Rows whose icon the creator picked by hand keep it when the link changes.
  const manual = useRef(new Set());
  const update = (i, patch) => onChange(links.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  return (
    <div className="stack tight">
      <div className="row between">
        <span className="label">More links (optional)</span>
        <span className="note small">
          {links.length} / {MAX_LINKS}
        </span>
      </div>
      {links.length > 0 && <p className="note small">Known sites get their icon automatically. Pick any icon, or Aa to show a title instead.</p>}
      {links.map((l, i) => (
        <div key={i} className="link-row">
          <IconPicker
            value={l.icon}
            onPick={(icon) => {
              manual.current.add(i);
              update(i, { icon });
              touch?.(`links.${i}.label`);
            }}
          />
          <label className="field">
            <input
              className={`input${err(`links.${i}.label`) ? ' bad' : ''}`}
              value={l.label}
              onChange={(e) => {
                update(i, { label: e.target.value });
                touch?.(`links.${i}.label`);
              }}
              placeholder={l.icon ? 'Title (optional)' : 'Title, e.g. Magic Eden'}
              aria-label={`Link ${i + 1} title`}
            />
            {err(`links.${i}.label`) && <span className="field-error">{err(`links.${i}.label`)}</span>}
          </label>
          <label className="field">
            <input
              className={`input${err(`links.${i}.url`) ? ' bad' : ''}`}
              value={l.url}
              onChange={(e) => {
                const url = e.target.value;
                const auto = manual.current.has(i) ? {} : { icon: brandFor(url)?.id ?? null };
                update(i, { url, ...auto });
                touch?.(`links.${i}.url`);
              }}
              placeholder="https://"
              aria-label={`Link ${i + 1} address`}
              inputMode="url"
            />
            {err(`links.${i}.url`) && <span className="field-error">{err(`links.${i}.url`)}</span>}
          </label>
          <button
            type="button"
            className="icon-btn"
            onClick={() => {
              manual.current = new Set([...manual.current].filter((j) => j !== i).map((j) => (j > i ? j - 1 : j)));
              onChange(links.filter((_, j) => j !== i));
            }}
            aria-label={`Remove link ${i + 1}`}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      ))}
      {links.length < MAX_LINKS && (
        <button type="button" className="btn ghost small-btn add-link" onClick={() => onChange([...links, { icon: null, label: '', url: '' }])}>
          + Add link
        </button>
      )}
    </div>
  );
}
