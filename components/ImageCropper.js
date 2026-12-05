'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Drag to move, zoom with the slider or the mouse wheel. The frame always stays filled.
 * onSave gets a Blob of outW × outH.
 */
export default function ImageCropper({ file, aspect, outW, outH, round = false, busy = false, onCancel, onSave }) {
  const frame = useRef(null);
  const drag = useRef(null);
  const [src, setSrc] = useState('');
  const [img, setImg] = useState(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [error, setError] = useState('');

  useEffect(() => {
    const url = URL.createObjectURL(file);
    setSrc(url);
    const el = new Image();
    el.onload = () => setImg(el);
    el.onerror = () => setError("This image couldn't be opened. Try another one.");
    el.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    const measure = () => {
      const w = frame.current?.clientWidth ?? 0;
      setBox({ w, h: w / aspect });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [aspect]);

  const base = img && box.w ? Math.max(box.w / img.naturalWidth, box.h / img.naturalHeight) : 1;
  const dw = img ? img.naturalWidth * base * zoom : 0;
  const dh = img ? img.naturalHeight * base * zoom : 0;

  const clamp = useCallback(
    (p, w = dw, h = dh) => ({
      x: Math.min(0, Math.max(box.w - w, p.x)),
      y: Math.min(0, Math.max(box.h - h, p.y)),
    }),
    [box.w, box.h, dw, dh]
  );

  // Start centred once the image and frame size are known.
  useEffect(() => {
    if (img && box.w) {
      setZoom(1);
      const w = img.naturalWidth * base;
      const h = img.naturalHeight * base;
      setPos({ x: (box.w - w) / 2, y: (box.h - h) / 2 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [img, box.w, box.h]);

  function setZoomKeepCentre(next) {
    const z = Math.min(4, Math.max(1, next));
    if (!img) return;
    const w = img.naturalWidth * base * z;
    const h = img.naturalHeight * base * z;
    const cx = (box.w / 2 - pos.x) / dw;
    const cy = (box.h / 2 - pos.y) / dh;
    setZoom(z);
    setPos(clamp({ x: box.w / 2 - cx * w, y: box.h / 2 - cy * h }, w, h));
  }

  function down(e) {
    if (!img) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { sx: e.clientX, sy: e.clientY, start: pos };
  }
  function move(e) {
    if (!drag.current) return;
    const d = drag.current;
    setPos(clamp({ x: d.start.x + e.clientX - d.sx, y: d.start.y + e.clientY - d.sy }));
  }
  function up() {
    drag.current = null;
  }

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const wheel = (e) => {
      e.preventDefault();
      setZoomKeepCentre(zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  });

  async function save() {
    if (!img) return;
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    const f = outW / box.w;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, pos.x * f, pos.y * f, dw * f, dh * f);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/webp', 0.92));
    if (!blob) return setError("Couldn't save this crop. Try another image.");
    onSave(blob);
  }

  return (
    <div className="stack">
      <div
        ref={frame}
        className={round ? 'cropper round' : 'cropper'}
        style={{ height: box.h || undefined, aspectRatio: box.h ? undefined : String(aspect) }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        {src && img && <img src={src} alt="" draggable={false} style={{ width: dw, height: dh, transform: `translate(${pos.x}px, ${pos.y}px)` }} />}
      </div>
      <label className="row gap-s">
        <span className="note small">Zoom</span>
        <input className="grow" type="range" min="1" max="4" step="0.01" value={zoom} onChange={(e) => setZoomKeepCentre(Number(e.target.value))} aria-label="Zoom" />
      </label>
      <p className="note small">Drag the image to move it. Scroll or use the slider to zoom.</p>
      {error && <p className="error">{error}</p>}
      <div className="row between">
        <button type="button" className="btn ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="btn primary" onClick={save} disabled={busy || !img}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
}
