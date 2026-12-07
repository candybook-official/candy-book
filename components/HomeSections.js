// The docs live on their own host when NEXT_PUBLIC_DOCS_URL is set.
const DOCS_HREF = process.env.NEXT_PUBLIC_DOCS_URL || '/docs';

// The home page below the collections: what Candybook is, how it works for creators and collectors, why use
// it, what $CANDYBOOK does, the platform's numbers so far, common questions and a last call to launch.
// Fee figures come from the live settings (`stats.fees`), so they follow /admin > Settings.

const fmt = (n) => Number(n).toLocaleString('en-US');
const pct = (n) => `${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;

function Icon({ d, bg }) {
  return (
    <span className="home-icon" style={{ background: bg }} aria-hidden="true">
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d={d} />
      </svg>
    </span>
  );
}

const I = {
  rocket: 'M5 15c-1.5 1.5-2 5-2 5s3.5-.5 5-2M9 11a11 11 0 0 1 11-8 11 11 0 0 1-8 11l-3 1-1-1 1-3zM14 10a1.5 1.5 0 1 0 0-.01M9 11l-3-1 2-3h4M13 15l1 3-3 2v-4',
  candy: 'M8 8l8 8M7 7a5 5 0 0 1 10 10A5 5 0 0 1 7 7zM7 7L3 5l1 4M17 17l4 2-1-4',
  swap: 'M4 8h13l-3-3M20 16H7l3 3',
  layers: 'M12 3l9 5-9 5-9-5 9-5zM3 13l9 5 9-5M3 17l9 5 9-5',
  curve: 'M3 20h18M4 18c5 0 7-3 9-7s4-7 7-7',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3zM9 12l2 2 4-4',
  crown: 'M3 8l4 4 5-7 5 7 4-4-2 11H5L3 8z',
  badge: 'M12 3l2.5 2 3.2-.3.6 3.1 2.7 1.8-1.4 2.9 1.4 2.9-2.7 1.8-.6 3.1-3.2-.3L12 22l-2.5-2-3.2.3-.6-3.1L3 15.4l1.4-2.9L3 9.6l2.7-1.8.6-3.1 3.2.3L12 3zM9 12l2 2 4-4',
  vote: 'M4 12h16v8H4zM8 12V5h8v7M10 8l1.5 1.5L14 7',
  code: 'M8 7l-5 5 5 5M16 7l5 5-5 5M13 5l-2 14',
  key: 'M14 10a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM13 12l8 8M17 16l2-2M19 18l2-2',
  flame: 'M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-3 2-4 2-7 2 1 3 3 3 5 1-2 1-5 0-8z',
};

export default function HomeSections({ stats, daoHref }) {
  const f = stats.fees;
  const feeLine = f ? `${pct(f.pct)} (${pct(f.holderPct)} if you hold $${fmt(f.holderUsd)} of $CANDYBOOK)` : 'a small fee';
  const showStats = stats.collections + stats.minted + stats.sales > 0 || stats.burned;

  return (
    <>
      {showStats && (
        <section className="home-stats" aria-label="Candybook so far">
          {stats.collections > 0 && (
            <div className="home-stat">
              <span className="home-stat-num">{fmt(stats.collections)}</span>
              <span className="note small">collections launched</span>
            </div>
          )}
          {stats.minted > 0 && (
            <div className="home-stat">
              <span className="home-stat-num">{fmt(stats.minted)}</span>
              <span className="note small">NFTs minted</span>
            </div>
          )}
          {stats.sales > 0 && (
            <div className="home-stat">
              <span className="home-stat-num">{fmt(stats.sales)}</span>
              <span className="note small">marketplace sales</span>
            </div>
          )}
          {stats.burned && (
            <div className="home-stat burn">
              <span className="home-stat-num">🔥 {stats.burned}</span>
              <span className="note small">$CANDYBOOK burned</span>
            </div>
          )}
        </section>
      )}

      <section className="home-block home-what" id="what-is-candybook">
        <div className="home-what-text">
          <span className="home-kicker">What is Candybook?</span>
          <h2 className="home-h2">An NFT launchpad and marketplace on Solana, sweetened by one token.</h2>
          <p className="home-lead">
            Creators launch collections without touching code. Collectors mint, trade and sell back to pools. Every payment on Candybook is made in $CANDYBOOK at the live price, and
            half of every fee is burned, so the more Candybook is used, the scarcer the token gets.
          </p>
        </div>
        <div className="home-pillars">
          <a className="card home-pillar" href="/create">
            <Icon d={I.rocket} bg="#FF8FC2" />
            <h3>Launch</h3>
            <p className="note small">Upload one zip. Candybook stores your art forever on Arweave, deploys the collection and puts your mint page live.</p>
          </a>
          <a className="card home-pillar" href="/">
            <Icon d={I.candy} bg="#7FE3C4" />
            <h3>Collect</h3>
            <p className="note small">Mint at a fixed price or on a bonding curve, pick the exact NFT where the creator allows it, and see every NFT&apos;s rarity.</p>
          </a>
          <a className="card home-pillar" href="/market">
            <Icon d={I.swap} bg="#B9A6FF" />
            <h3>Trade</h3>
            <p className="note small">List, buy, make offers and sweep floors on the marketplace. Royalties are always paid to creators.</p>
          </a>
        </div>
      </section>

      <section className="home-block" id="how-it-works">
        <span className="home-kicker">How it works</span>
        <h2 className="home-h2">Four steps either way</h2>
        <div className="home-how">
          <div className="card home-flow">
            <h3 className="home-h3">For creators</h3>
            <ol className="home-steps">
              <li>
                <strong>Add the details.</strong> Name, NFT standard, price or bonding curve, up to 10 mint phases, royalty and payout wallets.
              </li>
              <li>
                <strong>Upload a zip.</strong> Your images and metadata in one file; Candybook checks it before you pay.
              </li>
              <li>
                <strong>Review and pay.</strong> A SOL deposit for storage and rent, and a launch fee of {f ? `$${fmt(f.launchUsd)}` : 'a few dollars'} in $CANDYBOOK.
              </li>
              <li>
                <strong>Go live.</strong> Candybook deploys everything on chain. Follow it, airdrop, reveal and get paid from your Dashboard.
              </li>
            </ol>
            <a className="btn primary" href="/create">
              Launch a collection
            </a>
          </div>
          <div className="card home-flow">
            <h3 className="home-h3">For collectors</h3>
            <ol className="home-steps">
              <li>
                <strong>Sign in.</strong> With X, email or any Solana wallet. X and email give you a wallet automatically.
              </li>
              <li>
                <strong>Find a drop.</strong> Browse live collections, check rarity and traits, and look for the Protected and verified badges.
              </li>
              <li>
                <strong>Mint.</strong> Up to 10 at once. Short of $CANDYBOOK? Candybook swaps a little SOL for exactly what you need in the same flow.
              </li>
              <li>
                <strong>Trade or sell back.</strong> List on the marketplace any time, or sell bonding-curve NFTs straight back to the pool.
              </li>
            </ol>
            <a className="btn ghost" href="/market">
              Open the marketplace
            </a>
          </div>
        </div>
      </section>

      <section className="home-block" id="why-candybook">
        <span className="home-kicker">Why Candybook</span>
        <h2 className="home-h2">Everything a collection needs, in one place</h2>
        <div className="home-features">
          <div className="card home-feature">
            <Icon d={I.layers} bg="#FFE27A" />
            <h3>Three NFT standards</h3>
            <p className="note small">Metaplex Core, Legacy (Token Metadata) and Compressed for very large collections.</p>
          </div>
          <div className="card home-feature">
            <Icon d={I.curve} bg="#7FE3C4" />
            <h3>Bonding curves with a pool</h3>
            <p className="note small">Prices rise as NFTs are minted, and holders can always sell back to the pool.</p>
          </div>
          <div className="card home-feature">
            <Icon d={I.shield} bg="#B9A6FF" />
            <h3>Protected launches</h3>
            <p className="note small">The creator&apos;s share is held in escrow and paid out in two halves, so collectors can mint with confidence.</p>
          </div>
          <div className="card home-feature">
            <Icon d={I.crown} bg="#FF8FC2" />
            <h3>Royalties always paid</h3>
            <p className="note small">Every marketplace sale pays the creator&apos;s royalty, with offers, collection offers and sweeps built in.</p>
          </div>
          <div className="card home-feature">
            <Icon d={I.badge} bg="#8FD3FF" />
            <h3>Verified creators</h3>
            <p className="note small">Creators verify with X, so collections show who made them with a badge.</p>
          </div>
          <div className="card home-feature">
            <Icon d={I.key} bg="#FFB38A" />
            <h3>Fair, provable reveals</h3>
            <p className="note small">Hidden mints fix their order at launch with a published hash, so it can&apos;t be changed after the fact.</p>
          </div>
          <a className="card home-feature" href={daoHref}>
            <Icon d={I.vote} bg="#FFE27A" />
            <h3>A holder DAO</h3>
            <p className="note small">Holders propose and vote for free, and the treasury follows what they decide.</p>
          </a>
          <a className="card home-feature" href="/developers">
            <Icon d={I.code} bg="#7FE3C4" />
            <h3>An open API</h3>
            <p className="note small">Marketplace data and trading for bots and apps, with a free plan to start.</p>
          </a>
        </div>
      </section>

      <section className="home-block home-token" id="token">
        <div className="home-token-text">
          <span className="home-kicker">Powered by $CANDYBOOK</span>
          <h2 className="home-h2">Every payment burns a little candy</h2>
          <p className="home-lead">
            Prices are set in USD so they stay stable, and paid in $CANDYBOOK at the live price. Mints, marketplace sales and pool trades all carry a fee of {feeLine}.
          </p>
          <ul className="home-checks">
            <li>Half of every fee is burned for good.</li>
            <li>Half goes to the Candybook treasury.</li>
            <li>Holders pay less: the holder rate is checked live on every transaction.</li>
          </ul>
          <div className="row wrap gap-s">
            <a className="btn primary" href="/wallet">
              Get $CANDYBOOK
            </a>
            <a className="btn ghost" href={`${DOCS_HREF.replace(/\/+$/, '')}/costs`}>
              See every fee
            </a>
          </div>
        </div>
        <div className="home-split" aria-label="Where each fee goes">
          <div className="home-split-coin" aria-hidden="true">
            <Icon d={I.flame} bg="#FFE27A" />
          </div>
          <div className="home-split-bars">
            <div className="home-split-row">
              <span className="home-split-label">🔥 Burned</span>
              <span className="home-split-bar burn">50%</span>
            </div>
            <div className="home-split-row">
              <span className="home-split-label">🍬 Treasury</span>
              <span className="home-split-bar treasury">50%</span>
            </div>
          </div>
          <p className="note small">of every fee, on every transaction</p>
        </div>
      </section>

      <section className="home-block" id="faq">
        <span className="home-kicker">Questions</span>
        <h2 className="home-h2">Good to know</h2>
        <div className="home-faq">
          <details className="card">
            <summary>Do I need $CANDYBOOK before I mint?</summary>
            <p className="note">No. If you&apos;re short, Candybook swaps a little SOL from your wallet for exactly what you need, in the same flow. Keep about 0.01 SOL for network fees and rent.</p>
          </details>
          <details className="card">
            <summary>What does launching a collection cost?</summary>
            <p className="note">
              A launch fee of {f ? `$${fmt(f.launchUsd)}` : 'a few dollars'} in $CANDYBOOK, plus a SOL deposit for permanent storage, rent and network fees. The review page shows the exact
              amount, and the unused part of the deposit comes back when the mint closes.
            </p>
          </details>
          <details className="card">
            <summary>Can I sell an NFT back?</summary>
            <p className="note">Bonding-curve NFTs can be sold back to their pool at any time. Any NFT can be listed on the marketplace.</p>
          </details>
          <details className="card">
            <summary>Can I list NFTs I didn&apos;t mint on Candybook?</summary>
            <p className="note">Yes. NFTs from verified Solana collections can be listed and traded on the Candybook marketplace, with royalties paid.</p>
          </details>
          <details className="card">
            <summary>What does a Protected badge mean?</summary>
            <p className="note">The creator&apos;s share of the mint money is held in escrow: half is paid when the mint ends, the other half 14 days later.</p>
          </details>
          <details className="card">
            <summary>Where can I learn more?</summary>
            <p className="note">
              The <a href={DOCS_HREF}>docs</a> cover launching, minting, the marketplace, pools and the API step by step.
            </p>
          </details>
        </div>
      </section>

      <section className="home-cta">
        <h2 className="home-h2">Got a collection in a folder somewhere?</h2>
        <p className="home-lead">Turn it into a live mint today. No code, no Candy Machine setup, no stress.</p>
        <div className="row wrap gap-s">
          <a className="btn primary" href="/create">
            Launch a collection
          </a>
          <a className="btn ghost" href={DOCS_HREF}>
            Read the docs
          </a>
        </div>
      </section>
    </>
  );
}
