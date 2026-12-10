'use client';

import { useEffect } from 'react';
import ErrorScreen from '../components/ErrorScreen';

/** A page that broke while loading or running. "Try again" re-renders it. */
export default function Error({ error, reset }) {
  useEffect(() => {
    console.error(error);
    // Tell the team about errors in the browser (ones with a digest came from the server, which reports them itself).
    if (error?.digest) return;
    try {
      fetch('/api/client-error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: error?.message, stack: error?.stack, digest: error?.digest, page: window.location.href }),
        keepalive: true,
      }).catch(() => undefined);
    } catch {
      // nothing to do
    }
  }, [error]);
  return (
    <ErrorScreen
      code="500"
      title="Something went sticky"
      text="Part of this page broke while loading. Try again, and if it keeps happening, come back in a minute."
      digest={error?.digest}
      actions={[
        { label: 'Try again', onClick: () => reset(), primary: true },
        { label: 'Back home', href: '/' },
      ]}
    />
  );
}
