'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useApi, usd, short, solscanAccount, solscanTx } from '../client';
import Loader from '../Loader';
import CopyButton from '../CopyButton';
import { useDaoHref } from './DaoContext';
import { askText } from './ui';

const num = (n, dp = 0) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: dp });
const when = (d) => (d ? new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

export default function DaoTreasury() {
  const api = useApi();
  const href = useDaoHref();
  const [t, setT] = useState(undefined);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/api/dao/treasury')
      .then((d) => setT(d.treasury))
      .catch((e) => setError(e.message));
  }, [api]);

  if (error) return <p className="error">{error}</p>;
  if (t === undefined) return <Loader page label="Counting the candy" />;
  if (!t)
    return (
      <div className="card center">
        <h1 className="page-title flush">Treasury</h1>
        <p className="note">The treasury address will show here once it&rsquo;s set up.</p>
      </div>
    );

  return (
    <div className="dao-treasury">
      <h1 className="page-title">Treasury</h1>
      <section className="card dao-vault">
        <div>
          <span className="dao-kicker">Total value</span>
          <div className="dao-huge">{usd(t.usd)}</div>
          <div className="dao-balances">
            <div className="dao-balance">
              <span className="dao-stat-num">{num(t.sol, 3)}</span>
              <span className="note small">SOL</span>
            </div>
            <div className="dao-balance">
              <span className="dao-stat-num">{num(t.tokens)}</span>
              <span className="note small">${t.symbol}</span>
            </div>
          </div>
        </div>
        <div className="dao-vault-side">
          <span className="label">Treasury address</span>
          <div className="row gap-s">
            <code className="mono wrap-text">{t.address}</code>
            <CopyButton text={t.address} label="Copy address" />
          </div>
          <div className="row wrap gap-s">
            <a className="btn ghost" href={solscanAccount(t.address)} target="_blank" rel="noopener noreferrer">
              View on Solscan
            </a>
            {t.url && (
              <a className="btn ghost" href={t.url} target="_blank" rel="noopener noreferrer">
                View the multisig
              </a>
            )}
          </div>
          <p className="note small">A multisig wallet: payments need several team signatures, and go out only for proposals holders approved.</p>
        </div>
      </section>

      <div className="grid2 dao-treasury-cols">
        <section className="card">
          <h2 className="dao-h2">Paid by vote</h2>
          {t.paid.length === 0 ? (
            <p className="note small">Nothing paid out yet.</p>
          ) : (
            <ul className="dao-list">
              {t.paid.map((p) => (
                <li key={p.id}>
                  <Link href={href(`/p/${p.id}`)} className="dao-list-title">
                    #{p.id} {p.title}
                  </Link>
                  <span className="note small">
                    {p.ask ? `${askText(p.ask)} to ${short(p.ask.to)}` : 'No payment'}
                    {p.tx && (
                      <>
                        {' · '}
                        <a href={solscanTx(p.tx)} target="_blank" rel="noopener noreferrer">
                          tx
                        </a>
                      </>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="card">
          <h2 className="dao-h2">Recent activity</h2>
          {t.activity.length === 0 ? (
            <p className="note small">No transactions yet.</p>
          ) : (
            <ul className="dao-list">
              {t.activity.map((a) => (
                <li key={a.signature}>
                  <a href={solscanTx(a.signature)} target="_blank" rel="noopener noreferrer" className="mono">
                    {a.signature.slice(0, 10)}…{a.signature.slice(-6)}
                  </a>
                  <span className="note small">
                    {when(a.at)}
                    {!a.ok && ' · failed'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
