'use client';

import { useEffect, useState } from 'react';
import { short, useApi } from './client';
import { isDomainName } from '../lib/collection-rules.mjs';

/**
 * Under an address field: when the value is a Solana name (devswitch.sol), shows the wallet it points to
 * ("→ 8KZD…1CZs") or why it can't be used. Nothing for plain addresses.
 */
export default function NameHint({ value }) {
  const api = useApi();
  const v = String(value ?? '').trim();
  const isName = isDomainName(v);
  const [res, setRes] = useState(null);
  useEffect(() => {
    setRes(null);
    if (!isName) return undefined;
    let live = true;
    const t = setTimeout(() => {
      api(`/api/resolve?name=${encodeURIComponent(v)}`)
        .then((d) => live && setRes(d))
        .catch((e) => live && setRes({ error: e.message }));
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [api, v, isName]);
  if (!isName) return null;
  if (!res) return <span className="note small name-hint">Looking up {v.toLowerCase()}…</span>;
  if (!res.address) return <span className="field-error name-hint">{res.error || `${v} isn't registered`}</span>;
  return (
    <span className="note small name-hint ok" title={res.address}>
      {v.toLowerCase()} → <span className="mono">{short(res.address)}</span>
    </span>
  );
}
