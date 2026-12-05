'use client';

import { useState } from 'react';

function shorten(ca) {
  return ca.length > 14 ? `${ca.slice(0, 6)}…${ca.slice(-6)}` : ca;
}

export default function TokenBox({ ca }) {
  const [copied, setCopied] = useState(false);

  if (!ca) {
    return (
      <div className="token-box">
        <span className="token-ticker">$CANDYBOOK</span>
        <span className="token-note">Token coming soon</span>
      </div>
    );
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(ca);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  }

  return (
    <div className="token-box">
      <span className="token-ticker">$CANDYBOOK</span>
      <code className="token-ca" title={ca}>
        <span className="ca-full">{ca}</span>
        <span className="ca-short">{shorten(ca)}</span>
      </code>
      <button type="button" className="copy-btn" onClick={copy} aria-label="Copy contract address">
        {copied ? 'Copied!' : 'Copy CA'}
      </button>
    </div>
  );
}
