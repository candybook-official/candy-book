'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { SignInCard } from './SignInGate';
import { usePrivy } from '@privy-io/react-auth';
import { Modal, TxSteps, sol, symbol, solscanAccount, solscanTx, useApi, useConfirm, useMe, useTxFlow, useUpload } from './client';
import ImageCropper from './ImageCropper';
import Pager from './Pager';
import ShieldIcon from './ShieldIcon';
import VerifiedIcon from './VerifiedIcon';
import LinksEditor from './LinksEditor';
import { validateDetails } from '../lib/collection-rules.mjs';
import Loader from './Loader';
import Img from './Img';
import { AllowlistSnapshot, Announcements, CreatorAnalytics } from './CreatorTools';

// Creator tools for one launched collection: edit cover + banner, verify, reveal, airdrop, holder snapshot, share + embed, end mint.

function Copy({ text, label = 'Copy' }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn ghost small-btn"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          // clipboard blocked; the text is visible to copy by hand
        }
      }}
    >
      {done ? 'Copied' : label}
    </button>
  );
}

function Airdrop({ c, wallet, onDone }) {
  const api = useApi();
  const [text, setText] = useState('');
  const [history, setHistory] = useState([]);
  const [hist, setHist] = useState({ page: 1, pages: 1 });
  const [page, setPage] = useState(1);
  const flow = useTxFlow(wallet, { prepareUrl: `/api/collections/${c.id}/airdrop`, prepareBody: { recipients: text }, submitUrl: '/api/airdrop/submit' });
  const load = useCallback(() => {
    api(`/api/collections/${c.id}/airdrop?page=${page}&limit=10`)
      .then((d) => {
        setHistory(d.airdrops);
        setHist({ page: d.page, pages: d.pages });
      })
      .catch(() => undefined);
  }, [api, c.id, page]);
  useEffect(() => {
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [load]);
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).length;
  const [csvNote, setCsvNote] = useState('');
  async function loadCsv(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const body = (await file.text()).trim();
    const rows = body.split(/\r?\n/).filter((l) => l.trim()).length;
    // Added under anything already typed, so several files can be combined.
    setText((t) => (t.trim() ? `${t.trim()}\n${body}` : body));
    setCsvNote(`Added ${rows} lines from ${file.name}.`);
  }
  return (
    <div className="card stack">
      <h2 className="section-title">Airdrop</h2>
      <p className="note">Send NFTs from this collection to any wallets for free (team, giveaways, collabs). You pay each NFT&apos;s rent and network fee in SOL; unused SOL comes back.</p>
      {c.pricing === 'curve' && c.status === 'LIVE' && <p className="note small">Airdropped NFTs don&apos;t change the curve price and can&apos;t be sold back to the pool, since nobody paid into it for them. Holders can still trade them on the marketplace.</p>}
      {c.status !== 'LIVE' ? (
        <p className="note">Airdrops work while the collection is live.</p>
      ) : !c.canAirdrop ? (
        <p className="note">This collection was launched before airdrops existed.</p>
      ) : flow.stage === 'idle' ? (
        <>
          <textarea className="input area mono" rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={'One wallet or .sol name per line\nAdd ,3 to send 3 to that wallet'} spellCheck={false} />
          <div className="row wrap gap-s">
            <label className="btn ghost small-btn">
              Upload CSV
              <input type="file" accept=".csv,.txt,text/csv,text/plain" hidden onChange={loadCsv} />
            </label>
            <span className="note small">Columns: wallet, and optionally how many to send. A header row is fine.</span>
          </div>
          {csvNote && <p className="note small">{csvNote}</p>}
          <div className="row between">
            <span className="note small">{lines} lines</span>
            <button type="button" className="btn primary" disabled={flow.busy || !lines} onClick={flow.prepare}>
              {flow.busy ? 'Preparing…' : 'Review airdrop'}
            </button>
          </div>
          {flow.error && <p className="error">{flow.error}</p>}
        </>
      ) : (
        <TxSteps
          flow={flow}
          actionLabel="Pay and send"
          doneText="Paid! The NFTs are being sent now."
          onDone={() => {
            flow.reset();
            setText('');
            load();
            onDone();
          }}
        />
      )}
      {history.length > 0 && (
        <ul className="list">
          {history.map((h) => (
            <li key={h.id}>
              <span>
                {new Date(h.createdAt).toLocaleString()} · {h.sent} / {h.total} sent
                {h.error && <span className="note small block">{h.error}</span>}
              </span>
              <span className="note small">
                {h.status === 'DONE' ? (h.refundSignature && h.refundSignature !== 'none' ? <a href={solscanTx(h.refundSignature)} target="_blank" rel="noopener noreferrer">{`Refunded ${sol(h.refundLamports)} SOL`}</a> : 'Done') : 'Sending…'}
              </span>
            </li>
          ))}
        </ul>
      )}
      <Pager page={hist.page} pages={hist.pages} onPage={setPage} />
    </div>
  );
}

function PageDetails({ c, onChanged }) {
  const api = useApi();
  const initial = useCallback(
    () => ({ description: c.description || '', website: c.website || '', x: c.x || '', links: (c.links ?? []).map((l) => ({ icon: l.icon ?? null, label: l.label, url: l.url })) }),
    [c.description, c.website, c.x, c.links]
  );
  const [f, setF] = useState(initial);
  const [touched, setTouched] = useState({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const { errors } = useMemo(() => validateDetails(f), [f]);
  const err = (key) => (touched[key] && errors[key]) || '';
  const touch = (key) => setTouched((t) => (t[key] ? t : { ...t, [key]: true }));
  const set = (key) => (e) => {
    setF((x) => ({ ...x, [key]: e.target.value }));
    touch(key);
    setSaved(false);
  };
  const dirty = JSON.stringify(f) !== JSON.stringify(initial());

  async function save() {
    setTouched(Object.fromEntries(Object.keys(errors).map((k) => [k, true])));
    if (Object.keys(errors).length) return setError('Fix the fields marked in red.');
    setBusy(true);
    setError('');
    try {
      const d = await api(`/api/collections/${c.id}/details`, { method: 'PATCH', body: f });
      onChanged(d.collection);
      setSaved(true);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card stack">
      <h2 className="section-title">Page details</h2>
      <p className="note">Shown on your collection page. Change them any time.</p>
      <label className="field">
        <span className="label">Description</span>
        <textarea className={`input area${err('description') ? ' bad' : ''}`} rows={4} value={f.description} onChange={set('description')} />
        {err('description') && <span className="field-error">{err('description')}</span>}
      </label>
      <div className="grid2">
        <label className="field">
          <span className="label">Website</span>
          <input className={`input${err('website') ? ' bad' : ''}`} value={f.website} onChange={set('website')} placeholder="https://" />
          {err('website') && <span className="field-error">{err('website')}</span>}
        </label>
        <label className="field">
          <span className="label">X</span>
          <input className={`input${err('x') ? ' bad' : ''}`} value={f.x} onChange={set('x')} placeholder="@yourname" />
          {err('x') && <span className="field-error">{err('x')}</span>}
        </label>
      </div>
      <LinksEditor
        links={f.links}
        onChange={(links) => {
          setF((x) => ({ ...x, links }));
          setSaved(false);
        }}
        err={err}
        touch={touch}
      />
      {error && <p className="error">{error}</p>}
      <div className="row between">
        <span className="note small">{saved && !dirty ? 'Saved ✓' : dirty ? 'Unsaved changes' : ''}</span>
        <button type="button" className="btn primary" disabled={busy || !dirty} onClick={save}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
}

/** Protected launch: what is held, what has been paid out, and when the rest comes. */
/** Verified badge: post a one-time code from the collection's X account, then paste the post's link. */
function Verify({ c, onChanged }) {
  const api = useApi();
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const handle = /x\.com\/([A-Za-z0-9_]{1,15})\/?$/i.exec(c.x || '')?.[1] ?? null;
  async function send(body) {
    setBusy(body.action);
    setError('');
    try {
      const d = await api(`/api/collections/${c.id}/verify`, { method: 'POST', body });
      onChanged(d.collection);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }
  if (c.verified) {
    return (
      <div className="card stack">
        <h2 className="section-title">
          <VerifiedIcon size={22} /> Verified
        </h2>
        <p className="note">Your collection shows the verified badge everywhere on Candybook.</p>
        {c.verifyTweet && (
          <a className="note small link" href={c.verifyTweet} target="_blank" rel="noopener noreferrer">
            Verified by this post
          </a>
        )}
        <p className="note small">Changing the collection&apos;s X account removes the badge until you verify again.</p>
      </div>
    );
  }
  const site = typeof window !== 'undefined' ? window.location.origin : '';
  const text = c.verifyCode ? `Verifying ${c.name} on Candybook ✅ ${c.verifyCode}\n${site}/c/${c.slug}` : '';
  return (
    <div className="card stack">
      <h2 className="section-title">
        <VerifiedIcon size={22} /> Get verified
      </h2>
      <p className="note">Show buyers this collection is really yours: post a code from your collection&apos;s X account and we&apos;ll check it.</p>
      {!handle ? (
        <p className="note small">Add your X account in Page details first. The post must come from that account.</p>
      ) : !c.verifyCode ? (
        <button type="button" className="btn primary" disabled={busy === 'start'} onClick={() => send({ action: 'start' })}>
          {busy === 'start' ? 'Getting your code…' : 'Get my code'}
        </button>
      ) : (
        <>
          <p className="note small">1. Post this from @{handle} (the post must include the code):</p>
          <div className="summary verify-text">{text}</div>
          <div className="row gap-s">
            <Copy text={text} />
            <a className="btn ghost small-btn" href={`https://x.com/intent/post?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer">
              Post on X
            </a>
          </div>
          <p className="note small">2. Paste the link to your post:</p>
          <form
            className="tight-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (url.trim()) send({ action: 'check', url: url.trim() });
            }}
          >
            <input className="input grow" value={url} onChange={(e) => setUrl(e.target.value)} placeholder={`https://x.com/${handle}/status/…`} aria-label="Link to your post" />
            <button type="submit" className="btn primary" disabled={busy === 'check' || !url.trim()}>
              {busy === 'check' ? 'Checking…' : 'Verify'}
            </button>
          </form>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

function Escrow({ c }) {
  const e = c.escrowInfo;
  if (!c.escrow || !e) return null;
  const ended = ['ENDING', 'CLOSED'].includes(c.status);
  return (
    <div className="card stack">
      <h2 className="section-title">
        <ShieldIcon size={20} /> Protected launch
      </h2>
      <p className="note">Your share of the mint money is held by Candybook and paid to your payout wallets in two halves: when the mint ends, and 14 days later.</p>
      <div className="pool-stats">
        <div className="pool-stat">
          <span className="note small block">Held now</span>
          <span className="big">{e.held}</span>
          <span className="note small block">${symbol}</span>
        </div>
        <div className="pool-stat">
          <span className="note small block">Paid to you</span>
          <span className="big">{e.released}</span>
          <span className="note small block">${symbol}</span>
        </div>
      </div>
      <p className="note small">
        {e.stage === 'done'
          ? 'All paid out.'
          : e.stage === 'half'
            ? `First half paid. The rest is paid on ${new Date(e.secondAt).toLocaleString()}.`
            : ended
              ? 'The mint has ended: the first half is being paid now.'
              : 'The first half is paid when the mint ends (sold out, time up, or you end it).'}
      </p>
    </div>
  );
}

function Snapshot({ c }) {
  const { getAccessToken } = usePrivy();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function download() {
    setBusy(true);
    setError('');
    try {
      const token = await getAccessToken();
      const res = await fetch(`/api/collections/${c.id}/snapshot`, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Snapshot failed');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `${c.slug}-holders.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="card stack">
      <h2 className="section-title">Holder snapshot</h2>
      <p className="note">Everyone who holds an NFT from this collection right now, with how many they hold (CSV). Handy for rewards and allowlists.</p>
      <button type="button" className="btn ghost" disabled={busy || !c.collectionAddress} onClick={download}>
        {busy ? 'Taking snapshot…' : 'Download snapshot'}
      </button>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

function Share({ c }) {
  const [origin, setOrigin] = useState('');
  useEffect(() => setOrigin(window.location.origin), []);
  const page = `${origin}/c/${c.slug}`;
  const iframe = `<iframe src="${origin}/embed/${c.slug}" width="340" height="460" style="border:0;border-radius:24px" title="${c.name.replace(/"/g, '')} mint"></iframe>`;
  const button = `<a href="${page}" target="_blank" rel="noopener" style="display:inline-block;padding:12px 22px;border-radius:999px;background:#FF8FC2;color:#3A2140;border:3px solid #3A2140;font:700 16px system-ui,sans-serif;text-decoration:none">Mint ${c.name.replace(/[<>"]/g, '')} on Candybook</a>`;
  return (
    <div className="card stack">
      <h2 className="section-title">Share and embed</h2>
      <div className="stack tight">
        <span className="label">Mint page</span>
        <div className="row">
          <input className="input mono grow" readOnly value={page} />
          <Copy text={page} />
        </div>
        {c.referralPct > 0 && <p className="note small">Referrals are on ({c.referralPct}%): anyone signed in gets their own link on your mint page.</p>}
      </div>
      <div className="stack tight">
        <span className="label">Mint card for your website</span>
        <textarea className="input area mono" rows={3} readOnly value={iframe} />
        <div className="row">
          <Copy text={iframe} label="Copy card" />
          <a className="link" href={`/embed/${c.slug}`} target="_blank" rel="noopener noreferrer">
            Preview
          </a>
        </div>
      </div>
      <div className="stack tight">
        <span className="label">Mint button for your website</span>
        <textarea className="input area mono" rows={3} readOnly value={button} />
        <Copy text={button} label="Copy button" />
      </div>
    </div>
  );
}

const IMAGE_KINDS = {
  cover: { label: 'Cover', aspect: 1, outW: 1000, outH: 1000 },
  banner: { label: 'Banner', aspect: 3, outW: 1500, outH: 500 },
};

function EditImages({ c, onChanged, onClose }) {
  const upload = useUpload();
  const [kind, setKind] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function pick(k) {
    return (e) => {
      const f = e.target.files?.[0];
      e.target.value = '';
      if (!f) return;
      if (!f.type.startsWith('image/')) return setError('Choose an image');
      setError('');
      setKind(k);
      setFile(f);
    };
  }

  async function save(blob) {
    setBusy(true);
    setError('');
    try {
      const ext = blob.type === 'image/webp' ? 'webp' : 'png';
      const r = await upload(`/api/upload/${c.id}?kind=${kind}&ext=${ext}`, blob);
      onChanged(r.collection);
      setFile(null);
      setKind('');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const k = IMAGE_KINDS[kind];
  return (
    <Modal title={k ? `Fit your ${k.label.toLowerCase()}` : 'Edit images'} onClose={busy ? () => undefined : onClose} wide>
      {file && k ? (
        <ImageCropper
          file={file}
          aspect={k.aspect}
          outW={k.outW}
          outH={k.outH}
          round={kind === 'cover'}
          busy={busy}
          onCancel={() => {
            setFile(null);
            setKind('');
          }}
          onSave={save}
        />
      ) : (
        <div className="stack">
          <div className="edit-images">
            {c.image ? <Img className="cover-thumb" src={c.image} alt="" /> : <span />}
            <div className="stack tight">
              <strong>Cover</strong>
              <span className="note small">Square. Shown on your collection page and in Explore.</span>
              <label className="btn ghost small-btn">
                Change cover
                <input type="file" accept="image/*" onChange={pick('cover')} hidden />
              </label>
            </div>
          </div>
          <div className="edit-images">
            {c.banner ? <Img className="banner-thumb" src={c.banner} alt="" /> : <span />}
            <div className="stack tight">
              <strong>Banner</strong>
              <span className="note small">Wide, 3 : 1. Shown at the top of your collection page.</span>
              <label className="btn ghost small-btn">
                {c.banner ? 'Change banner' : 'Add banner'}
                <input type="file" accept="image/*" onChange={pick('banner')} hidden />
              </label>
            </div>
          </div>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </Modal>
  );
}

export default function ManageCollection({ id }) {
  const me = useMe();
  const api = useApi();
  const [c, setC] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [editing, setEditing] = useState(false);
  const [confirm, confirmUi] = useConfirm();

  const load = useCallback(() => {
    api(`/api/collections/${id}`)
      .then((d) => setC(d.collection))
      .catch((e) => setError(e.message));
  }, [api, id]);
  useEffect(() => {
    if (!me.authenticated) return;
    load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [me.authenticated, load]);

  async function act(path, ask) {
    if (ask && !(await confirm(ask))) return;
    setBusy(path);
    setError('');
    try {
      const d = await api(`/api/collections/${id}/${path}`, { method: 'POST', body: {} });
      setC(d.collection);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }

  if (!me.ready) return <Loader page />;
  if (!me.authenticated) {
    return (
      <SignInCard title="Sign in to manage your collection" text="Use the account you launched it with." />
    );
  }
  if (error && !c) return <p className="error">{error}</p>;
  if (!c) return <Loader page label="Loading your collection" />;
  // A listed (outside) project its team claimed: page details, images, the verified badge and a holder snapshot.
  if (c.status === 'EXTERNAL') {
    return (
      <div className="stack">
        {editing && <EditImages c={c} onChanged={setC} onClose={() => setEditing(false)} />}
        <div className="card row between wrap gap-s">
          <span className="row">
            {c.image && <Img className="mini" src={c.image} alt="" />}
            <span>
              <strong className="col-card-name">
                {c.name}
                {c.verified && <VerifiedIcon size={16} />}
              </strong>
              <span className="note small block">Listed project · claimed by you</span>
            </span>
          </span>
          <span className="row">
            <button type="button" className="btn ghost small-btn" onClick={() => setEditing(true)}>
              Edit images
            </button>
            <a className="btn ghost small-btn" href={`/c/${c.slug}`}>
              View page
            </a>
            {c.collectionAddress && (
              <a className="btn ghost small-btn" href={solscanAccount(c.collectionAddress)} target="_blank" rel="noopener noreferrer">
                On-chain
              </a>
            )}
          </span>
        </div>
        {error && <p className="error">{error}</p>}
        {c.collectionAddress && <CreatorAnalytics c={c} />}
        <div className="tools-grid">
          <PageDetails key={c.id} c={c} onChanged={setC} />
          <Verify c={c} onChanged={setC} />
          <Snapshot c={c} />
          <Announcements c={c} />
        </div>
      </div>
    );
  }
  if (!['LIVE', 'ENDING', 'CLOSED'].includes(c.status)) {
    return (
      <div className="card center signin-card">
        <p className="note">This collection isn&apos;t live yet.</p>
        <a className="btn primary" href={`/create?id=${c.id}`}>
          Continue setup
        </a>
      </div>
    );
  }

  return (
    <div className="stack">
      {confirmUi}
      {editing && <EditImages c={c} onChanged={setC} onClose={() => setEditing(false)} />}
      <div className="card row between wrap gap-s">
        <span className="row">
          {c.image && <Img className="mini" src={c.image} alt="" />}
          <span>
            <strong className="col-card-name">
              {c.name}
              {c.verified && <VerifiedIcon size={16} />}
            </strong>
            <span className="note small block">
              {c.minted.toLocaleString()} / {c.supply.toLocaleString()} minted · {c.status === 'LIVE' ? 'Live' : c.status === 'ENDING' ? 'Closing' : 'Closed'}
            </span>
          </span>
        </span>
        <span className="row">
          <button type="button" className="btn ghost small-btn" onClick={() => setEditing(true)}>
            Edit
          </button>
          <a className="btn ghost small-btn" href={`/c/${c.slug}`}>
            View page
          </a>
          {c.collectionAddress && (
            <a className="btn ghost small-btn" href={solscanAccount(c.collectionAddress)} target="_blank" rel="noopener noreferrer">
              On-chain
            </a>
          )}
        </span>
      </div>
      {error && <p className="error">{error}</p>}

      {c.collectionAddress && <CreatorAnalytics c={c} />}

      <div className="tools-grid">
        {c.hiddenMint && (
          <div className="card stack">
            <h2 className="section-title">Reveal</h2>
            {c.revealed ? (
              <p className="note">Revealed. New mints get their art right after they&apos;re minted.</p>
            ) : c.revealRequested ? (
              <p className="note">Revealing… minted NFTs are getting their art now.</p>
            ) : (
              <>
                <p className="note">Your NFTs show the placeholder until you reveal. If you don&apos;t, they reveal automatically when the mint ends.</p>
                <button type="button" className="btn primary" disabled={busy === 'reveal'} onClick={() => act('reveal', { title: 'Reveal the art now?', text: "Every minted NFT gets its real art, and new mints are revealed right away. This can't be undone.", ok: 'Reveal now' })}>
                  {busy === 'reveal' ? 'Starting…' : 'Reveal now'}
                </button>
              </>
            )}
            {c.revealHash && <p className="note small mono">Reveal commitment: {c.revealHash}</p>}
          </div>
        )}

        <Verify c={c} onChanged={setC} />
        <Escrow c={c} />
        <PageDetails key={c.id} c={c} onChanged={setC} />
        <Airdrop c={c} wallet={me.wallet} onDone={load} />
        <Snapshot c={c} />
        <Announcements c={c} />
        {c.status === 'LIVE' && <AllowlistSnapshot c={c} onDone={load} />}
        <Share c={c} />

        {c.status === 'LIVE' && (
          <div className="card stack">
            <h2 className="section-title">End the mint</h2>
            <p className="note">Close the mint now. Unminted items can&apos;t be minted any more; your rent and unused SOL are refunded.</p>
            <button
              type="button"
              className="btn ghost"
              disabled={busy === 'end'}
              onClick={() =>
                act('end', {
                  title: `End the mint for ${c.name}?`,
                  text: "Unminted items won't be mintable any more. Your rent and unused SOL come back to your wallet.",
                  ok: 'End mint now',
                  danger: true,
                })
              }
            >
              {busy === 'end' ? 'Ending…' : 'End mint now'}
            </button>
          </div>
        )}
      </div>
      {c.status === 'CLOSED' && c.refundSignature && c.refundSignature !== 'none' && (
        <a className="note small link" href={solscanTx(c.refundSignature)} target="_blank" rel="noopener noreferrer">
          Refunded {sol(c.refundLamports)} SOL to your wallet
        </a>
      )}
    </div>
  );
}
