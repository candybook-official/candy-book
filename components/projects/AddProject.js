'use client';

import { useState } from 'react';
import { useApi, useMe } from '../client';
import Img from '../Img';
import ClaimBox from './ClaimBox';

// Add an outside Solana collection to Candybook by its address. Anyone signed in can add one; its team can claim it.
export default function AddProject() {
  const me = useMe();
  const api = useApi();
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [res, setRes] = useState(null);

  async function add(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setRes(null);
    try {
      setRes(await api('/api/projects', { method: 'POST', body: { address: address.trim() } }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!me.authenticated) {
    return (
      <div className="card center signin-card gate-card">
        <span className="gate-icon" aria-hidden="true">
          🍬
        </span>
        <h2 className="section-title">Sign in to add a project</h2>
        <p className="note">Bring any verified Solana NFT collection to Candybook: it gets a page, trading and holder tools.</p>
        <button type="button" className="btn primary" onClick={me.login}>
          Sign in
        </button>
      </div>
    );
  }

  return (
    <div className="stack">
      <form className="card stack" onSubmit={add}>
        <label className="field">
          <span className="label">Collection address</span>
          <input className="input mono" value={address} onChange={(e) => setAddress(e.target.value.trim())} placeholder="The on-chain collection address" spellCheck={false} />
        </label>
        <p className="note small">Find it on Solscan or Magic Eden (the &quot;collection&quot; / verified collection address). Any verified collection works: Metaplex Core, Token Metadata, programmable or compressed.</p>
        {error && <p className="error">{error}</p>}
        <button type="submit" className="btn primary" disabled={busy || address.length < 32} data-umami-event="project-add">
          {busy ? 'Looking it up…' : 'Add project'}
        </button>
      </form>
      {res && (
        <div className="card stack">
          <div className="row gap-s">
            {res.project.image ? <Img className="mini" src={res.project.image} alt="" /> : <span className="mini thumb-blank">🍬</span>}
            <span className="grow">
              <strong>{res.project.name}</strong>
              <span className="note small block">{res.launched ? 'Launched on Candybook' : res.project.claimed ? 'Listed · claimed by its team' : 'Listed on Candybook'}</span>
            </span>
            <a className="btn ghost small-btn" href={`/c/${res.project.slug}`}>
              View page
            </a>
          </div>
          {!res.launched && (
            <>
              <h2 className="section-title">Is this your project?</h2>
              <ClaimBox slug={res.project.slug} />
            </>
          )}
        </div>
      )}
    </div>
  );
}
