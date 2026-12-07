'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useApi, useMe, usd, symbol } from '../client';
import Img from '../Img';
import Loader from '../Loader';
import Pager from '../Pager';
import { useDaoHref } from './DaoContext';
import { ProposalCard } from './ui';

// The main site (DAO pages may be on their own subdomain).
const MAIN = (process.env.NEXT_PUBLIC_SITE_URL || '').replace(/\/+$/, '');
const num = (n, dp = 0) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: dp });

export default function DaoHome() {
  const api = useApi();
  const href = useDaoHref();
  const { authenticated, wallet, login, ready } = useMe();
  const [ov, setOv] = useState(null);
  const [list, setList] = useState(null);
  const [mine, setMine] = useState(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/api/dao')
      .then(setOv)
      .catch((e) => setError(e.message));
  }, [api]);

  const loadList = useCallback(
    (p) =>
      api(`/api/dao/proposals?page=${p}`)
        .then(setList)
        .catch((e) => setError(e.message)),
    [api]
  );
  useEffect(() => {
    loadList(page);
  }, [loadList, page, wallet]);

  useEffect(() => {
    if (!wallet) return setMine(null);
    api('/api/dao/me')
      .then(setMine)
      .catch(() => setMine(null));
  }, [api, wallet]);

  if (error && !ov) return <p className="error">{error}</p>;
  if (!ov) return <Loader page label="Loading the DAO" />;
  if (!ov.ready)
    return (
      <div className="card center dao-empty">
        <h1 className="page-title flush">Candybook DAO</h1>
        <p className="note">The DAO opens soon. Check back shortly.</p>
      </div>
    );

  const s = ov.stats;
  return (
    <div className="dao-home">
      <section className="dao-hero">
        <div className="dao-hero-text">
          <span className="dao-kicker">Holders decide 🍬</span>
          <h1 className="dao-title">
            The <span className="accent">{ov.collection.name}</span> DAO
          </h1>
          <p className="dao-lead">
            Every {ov.collection.name} NFT is a vote. Rarer NFTs carry more weight. Votes are free signatures, never transactions, and the treasury pays out only
            what holders approve.
          </p>
          <div className="row wrap gap-s">
            <Link href={href('/new')} className="btn primary">
              Make a proposal
            </Link>
            <a href="#votes" className="btn ghost">
              See the votes
            </a>
          </div>
        </div>
        <div className="dao-art" aria-hidden={ov.art.length ? undefined : 'true'}>
          {ov.art.length ? (
            ov.art.slice(0, 8).map((a, i) => (
              <div key={i} className={`dao-art-tile t${i}`}>
                <Img src={a.image} alt={a.name} loading="lazy" />
              </div>
            ))
          ) : ov.collection.image ? (
            <div className="dao-art-tile solo">
              <Img src={ov.collection.image} alt={ov.collection.name} />
            </div>
          ) : null}
        </div>
      </section>

      <section className="dao-stats">
        <Stat label="Holders" value={num(s.holders)} />
        <Stat label="NFTs voting" value={num(s.nfts)} />
        <Stat label="Total votes" value={num(s.power)} hint="with rarity weight" />
        <Stat label="Decisions" value={num(s.decided)} />
        <Stat label="Treasury" value={ov.treasury ? usd(ov.treasury.usd) : '—'} link={href('/treasury')} />
      </section>

      {ready && (
        <section className="card dao-you">
          {!authenticated ? (
            <div className="row between">
              <div>
                <h2 className="dao-h2">Your voting power</h2>
                <p className="note small">Sign in with the wallet that holds your {ov.collection.name} NFTs.</p>
              </div>
              <button type="button" className="btn primary" onClick={login}>
                Sign in
              </button>
            </div>
          ) : !mine ? (
            <Loader small label="Checking your NFTs" />
          ) : (
            <div className="row between">
              <div className="row gap-s">
                <span className="dao-power-num">{num(mine.power + mine.receivedPower)}</span>
                <div>
                  <h2 className="dao-h2">{mine.power + mine.receivedPower === 1 ? 'vote' : 'votes'} in your hands</h2>
                  <p className="note small">
                    {mine.nfts.length} NFT{mine.nfts.length === 1 ? '' : 's'}
                    {mine.receivedPower ? ` · ${num(mine.receivedPower)} delegated to you` : ''}
                    {mine.delegate ? ' · you delegate your votes' : ''}
                    {!mine.holder && !mine.receivedPower ? ` · hold a ${ov.collection.name} NFT to vote` : ''}
                  </p>
                </div>
              </div>
              <div className="row wrap gap-s">
                {!mine.holder && ov.collection.slug && (
                  <a className="btn primary" href={`${MAIN}/c/${ov.collection.slug}`}>
                    Get an NFT
                  </a>
                )}
                <Link href={href('/me')} className="btn ghost">
                  My DAO
                </Link>
              </div>
            </div>
          )}
        </section>
      )}

      {list?.mine?.length > 0 && (
        <section className="dao-section">
          <h2 className="dao-h2">Your proposals in review</h2>
          <div className="dao-grid">
            {list.mine.map((v) => (
              <ProposalCard key={v.id} v={v} />
            ))}
          </div>
        </section>
      )}

      <section className="dao-section" id="votes">
        <div className="row between">
          <h2 className="dao-h2">
            Open votes {list?.active?.length ? <span className="dao-count">{list.active.length}</span> : null}
          </h2>
        </div>
        {!list ? (
          <Loader small />
        ) : list.active.length ? (
          <div className="dao-grid">
            {list.active.map((v) => (
              <ProposalCard key={v.id} v={v} />
            ))}
          </div>
        ) : (
          <div className="card muted center">
            <p className="note">No votes open right now.</p>
            <Link href={href('/new')} className="btn ghost">
              Propose something
            </Link>
          </div>
        )}
      </section>

      {list && list.ended.length > 0 && (
        <section className="dao-section">
          <h2 className="dao-h2">Past votes</h2>
          <div className="dao-grid">
            {list.ended.map((v) => (
              <ProposalCard key={v.id} v={v} />
            ))}
          </div>
          <Pager page={list.page} pages={list.pages} onPage={setPage} />
        </section>
      )}

      <section className="dao-section">
        <h2 className="dao-h2">How it works</h2>
        <div className="dao-how">
          <div className="card dao-step">
            <span className="dao-step-n">1</span>
            <h3>Holders propose</h3>
            <p className="note small">
              Hold {ov.proposeMin} {ov.collection.name} NFT{ov.proposeMin === 1 ? '' : 's'} or more to make a proposal: a yes/no question or a choice of options,
              with an optional payment from the treasury.
              {ov.review ? ' The team checks it for spam before voting opens.' : ''}
            </p>
          </div>
          <div className="card dao-step">
            <span className="dao-step-n">2</span>
            <h3>A snapshot is taken</h3>
            <p className="note small">When voting opens, every holder&rsquo;s power is fixed. Buying or moving NFTs after that doesn&rsquo;t change that vote.</p>
          </div>
          <div className="card dao-step">
            <span className="dao-step-n">3</span>
            <h3>Vote for free</h3>
            <p className="note small">You vote by signing a message with your wallet. No transaction, no fee. You can change your vote until it closes.</p>
          </div>
          <div className="card dao-step">
            <span className="dao-step-n">4</span>
            <h3>The treasury follows</h3>
            <p className="note small">
              A vote passes with {ov.quorumPct}% of all votes taking part and a clear winner. Approved payments go out from the multisig treasury, linked on the proposal.
            </p>
          </div>
        </div>
        <div className="card dao-tiers">
          <h3 className="dao-h3">Rarity weight</h3>
          <div className="dao-tier-row">
            {ov.tiers.map((t) => (
              <div key={t.label} className={`dao-tier w${t.weight}`}>
                <span className="dao-tier-x">×{t.weight}</span>
                <span className="note small">{t.label}</span>
              </div>
            ))}
          </div>
          <p className="note small">Rank by rarity in the collection. Abstain votes count toward the quorum but not for or against.</p>
        </div>
      </section>

      {ov.treasury && (
        <Link href={href('/treasury')} className="card dao-treasury-teaser">
          <div>
            <span className="dao-kicker">Treasury</span>
            <div className="dao-big">{usd(ov.treasury.usd)}</div>
            <p className="note small">
              {num(ov.treasury.sol, 3)} SOL · {num(ov.treasury.tokens)} ${ov.treasury.symbol || symbol}
            </p>
          </div>
          <span className="btn ghost">Open the treasury →</span>
        </Link>
      )}
    </div>
  );
}

function Stat({ label, value, hint, link }) {
  const body = (
    <>
      <span className="dao-stat-num">{value}</span>
      <span className="note small">
        {label}
        {hint ? <em className="dao-stat-hint"> · {hint}</em> : null}
      </span>
    </>
  );
  return link ? (
    <Link href={link} className="card dao-stat">
      {body}
    </Link>
  ) : (
    <div className="card dao-stat">{body}</div>
  );
}
