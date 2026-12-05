'use client';

import { useState } from 'react';
import { Modal, useApi } from './client';

const CANCELLABLE = ['DRAFT', 'INVALID', 'READY'];

/**
 * "Cancel" for a collection that hasn't been paid for: asks first, then deletes it and everything
 * uploaded for it. `onDone` runs after it's gone.
 */
export default function CancelCollection({ c, onDone, className = 'link-btn danger-link' }) {
  const api = useApi();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!CANCELLABLE.includes(c.status)) return null;

  async function cancel() {
    setBusy(true);
    setError('');
    try {
      await api(`/api/collections/${c.id}`, { method: 'DELETE' });
      setOpen(false);
      onDone?.();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen(true);
        }}
      >
        Cancel
      </button>
      {open && (
        <Modal title={`Cancel ${c.name}?`} onClose={busy ? undefined : () => setOpen(false)}>
          <div className="stack">
            <p>This deletes the collection, its details and everything you uploaded for it. It can&apos;t be undone.</p>
            <p className="note small">Nothing has been paid yet, so there&apos;s nothing to refund.</p>
            {error && <p className="error">{error}</p>}
            <div className="row gap-s">
              <button type="button" className="btn ghost grow" disabled={busy} onClick={() => setOpen(false)}>
                Keep it
              </button>
              <button type="button" className="btn danger grow" disabled={busy} onClick={cancel}>
                {busy ? 'Deleting…' : 'Yes, delete it'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
