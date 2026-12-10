import { ROUTES } from '../../lib/api-v1';
import CopyButton from '../CopyButton';

/*
 * Every docs page, in sidebar order. Each has a slug (its path), a group (sidebar heading), a title,
 * a description (for link previews) and a Body. Bodies get L (docs link builder) and site (main site URL).
 * The API reference is generated from lib/api-v1.js, the same list the API runs on.
 * New pages under api/ must also be added to the docs-host list in proxy.js (so they aren't sent to the API).
 */

const Code = ({ children }) => (
  <div className="code-wrap">
    <pre className="code">{children}</pre>
    {typeof children === 'string' && <CopyButton text={children} label="Copy code" className="code-copy" />}
  </div>
);
const Note = ({ children }) => <div className="doc-note">{children}</div>;

function Table({ head, rows }) {
  return (
    <div className="doc-table-wrap">
      <table className="doc-table">
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Getting started ──

function Intro({ L, site }) {
  return (
    <>
      <p className="lead">
        Candybook is an NFT launchpad and marketplace on Solana. Creators launch collections; collectors mint, trade and sell back to pools. Every payment on Candybook is made in{' '}
        <strong>$CANDYBOOK</strong> at the live price.
      </p>
      <div className="doc-cards">
        <a className="card" href={L('getting-started')}>
          <strong>Getting started</strong>
          <span className="note small">Sign in, get $CANDYBOOK, find your way around.</span>
        </a>
        <a className="card" href={L('launching')}>
          <strong>Launch a collection</strong>
          <span className="note small">Zip format, standards, pricing, phases and costs.</span>
        </a>
        <a className="card" href={L('marketplace')}>
          <strong>Marketplace</strong>
          <span className="note small">List, buy, offers, sweeps and royalties.</span>
        </a>
        <a className="card" href={L('api')}>
          <strong>API</strong>
          <span className="note small">Marketplace data and trading for bots and apps.</span>
        </a>
      </div>
      <h2>At a glance</h2>
      <ul>
        <li>
          <strong>Three NFT standards:</strong> Metaplex Core, Legacy (Token Metadata) and Compressed.
        </li>
        <li>
          <strong>Two pricing modes:</strong> a fixed price, or a bonding curve with a pool you can always sell back to.
        </li>
        <li>
          <strong>Protected launches:</strong> the creator&apos;s money is held and paid out in two halves.
        </li>
        <li>
          <strong>A marketplace</strong> priced in USD with royalties always paid, offers, collection offers, sweeps and rarity.
        </li>
        <li>
          <strong>Low fees:</strong> 2.5% (1.5% if you hold $100 of $CANDYBOOK). Half goes to the treasury, half is burned.
        </li>
      </ul>
      <p>
        Ready? <a href={site || '/'}>Open Candybook</a>.
      </p>
    </>
  );
}

function GettingStarted({ site }) {
  return (
    <>
      <h2>Sign in</h2>
      <p>
        Press <strong>Sign in</strong> and use X, email, or a Solana wallet (Phantom, Solflare and others). Signing in with X or email gives you a wallet automatically; you can export
        its key any time.
      </p>
      <h2>Get $CANDYBOOK</h2>
      <p>
        Everything on Candybook is paid in $CANDYBOOK. You don&apos;t need to buy it first: whenever you&apos;re short, Candybook offers to swap a little SOL from your wallet for exactly what
        you need. You can also buy and sell on the <a href={`${site}/wallet`}>Wallet</a> page.
      </p>
      <p>Keep a little SOL too (about 0.01) for network fees and NFT rent.</p>
      <h2>The pages</h2>
      <Table
        head={['Page', 'What it is for']}
        rows={[
          ['Explore', 'Live and past collections; mint from their pages.'],
          ['Marketplace', 'Collections with NFTs for sale, and every marketplace transaction.'],
          ['Create', 'Launch your own collection.'],
          ['Dashboard', 'Your collections: setup, live stats, airdrops, payouts.'],
          ['Wallet', 'Balances, buy / sell / withdraw, your NFTs, listings and offers, profile verification.'],
          ['Developers', 'API keys and plans.'],
        ]}
      />
      <h2>Holder rate</h2>
      <p>Hold $100 or more of $CANDYBOOK and every fee you pay drops from 2.5% to 1.5%. It&apos;s checked live on every transaction.</p>
      <h2>Verified profile</h2>
      <p>
        On the Wallet page you can verify your X account: post a one-time code from it and paste the post link. Your collections then show &quot;by @you&quot; with a badge, and anyone can open
        your profile to see what you&apos;ve launched. Search finds profiles by X username too.
      </p>
    </>
  );
}

// ── Creators ──

function Launching({ L }) {
  return (
    <>
      <p className="lead">Launching takes four steps: details, upload, review and pay, launch. Candybook does the on-chain work for you.</p>
      <h2>1. Details</h2>
      <ul>
        <li>Name, symbol, description, website, X and up to 6 links.</li>
        <li>
          <strong>Standard</strong>: Core, Legacy or Compressed (see below).
        </li>
        <li>
          <strong>Who picks the NFT</strong>: random, or buyers pick the exact one they want (Core and Compressed).
        </li>
        <li>
          <strong>Pricing</strong>: fixed price per phase, or a bonding curve (see <a href={L('pool')}>Bonding curve and pool</a>).
        </li>
        <li>
          <strong>Phases</strong>: up to 10, each with its own time, price, per-wallet limit, supply cap and who can mint: everyone, an allowlist, holders of another NFT collection, or
          holders of a minimum USD amount of $CANDYBOOK.
        </li>
        <li>
          <strong>Royalty</strong> on every marketplace sale, paid to your payout wallets.
        </li>
        <li>
          <strong>Payouts</strong>: up to 4 wallets with percentages.
        </li>
        <li>
          <strong>Referral reward</strong>: up to 50% of the price to whoever shared the link that led to a mint.
        </li>
        <li>
          <strong>Hidden mint</strong>: everyone sees placeholder art until you reveal.
        </li>
        <li>
          <strong>Protected</strong>: your share of the mint money is held and paid out in two halves (see below).
        </li>
      </ul>
      <h2>2. Upload</h2>
      <p>One zip with every image and its metadata:</p>
      <Code>{`images/0.png  images/1.png  ...   (any image format)
metadata/0.json  metadata/1.json  ...
collection.png   your collection image
banner.png       optional: wide banner for your page
hidden.png       optional: placeholder art for a hidden mint`}</Code>
      <p>Each metadata file needs a &quot;name&quot; (up to 32 characters) and can have &quot;description&quot; and &quot;attributes&quot;. Numbering starts at 0 with no gaps.</p>
      <Code>{`{
  "name": "Candy #0",
  "description": "A sweet one",
  "attributes": [
    { "trait_type": "Background", "value": "Pink" },
    { "trait_type": "Hat", "value": "Party Hat" }
  ]
}`}</Code>
      <h2>3. Review and pay</h2>
      <p>
        You see exactly what the launch costs, with live prices that refresh every 20 seconds: a SOL deposit (storage, rent and network fees, plus a buffer) and the launch fee in $CANDYBOOK.
        See <a href={L('costs')}>Costs and fees</a>.
      </p>
      <h2>4. Launch</h2>
      <p>Candybook uploads every file to permanent storage (Arweave), creates the collection on chain, sets up minting and puts your page live. You can follow the progress on your Dashboard.</p>
      <h2>Standards compared</h2>
      <Table
        head={['', 'Core', 'Legacy', 'Compressed']}
        rows={[
          ['What it is', 'Metaplex Core: one account per NFT', 'Token Metadata NFTs (the classic standard)', 'Bubblegum: NFTs in a merkle tree'],
          ['Cost to launch', 'Lowest (buyers pick) / Candy Machine rent, refunded', 'Candy Machine rent, refunded', 'Tree rent, kept'],
          ['Cost per mint (buyer)', '≈ 0.003 SOL', '≈ 0.012 SOL', 'Network fee only'],
          ['Best for', 'Most collections', 'Maximum wallet and tool support', 'Very large collections'],
        ]}
      />
      <h2>Protected launches</h2>
      <p>
        Your share of every mint waits in escrow. Half is paid to your payout wallets when the mint ends (sold out, time up, or you end it), the other half 14 days later. Collectors see a
        Protected badge on your page.
      </p>
      <h2>After launch</h2>
      <ul>
        <li>Edit the description, website and links any time.</li>
        <li>Airdrop up to 500 NFTs per batch to any wallets (you pay their rent).</li>
        <li>Reveal a hidden mint. The order is fixed at launch by a published hash, so it can&apos;t be changed.</li>
        <li>End the mint early.</li>
        <li>Verify your collection with X for the badge.</li>
      </ul>
      <h2>Cancelling</h2>
      <p>Until you pay, you can cancel a collection from your Dashboard or the create page. Everything you uploaded is deleted.</p>
      <h2>When the mint closes</h2>
      <p>
        Candybook closes the Candy Machine (getting its rent back), hands the collection&apos;s authority to you, and refunds whatever is left of your deposit automatically: the unused buffer
        plus the Candy Machine rent.
      </p>
    </>
  );
}

function Minting() {
  return (
    <>
      <p>Open a collection and press Mint. The price is shown in USD and paid in $CANDYBOOK at the live price, plus the fee.</p>
      <ul>
        <li>If you&apos;re short of $CANDYBOOK, Candybook swaps a little SOL for exactly what you need first.</li>
        <li>You pay the NFT&apos;s rent and the network fee in SOL (about 0.003 SOL for Core, 0.012 for Legacy, almost nothing for Compressed).</li>
        <li>Where buyers pick, choose the exact NFT. Otherwise you get a random one.</li>
        <li>
          Mint as many as you like at once: set How many before you press Mint (random mints, or random picks where buyers pick). Each is its own transaction at the price it would cost one by one,
          so on a bonding curve each one costs a step more.
        </li>
        <li>The collection page shows every NFT in the collection with its rarity rank and traits, and which ones are minted already. Filter by trait or show only the ones not minted yet.</li>
        <li>Phases can be limited to an allowlist, holders of another collection, or $CANDYBOOK holders. The mint page tells you whether you can mint in each phase.</li>
      </ul>
      <h2>Rarity</h2>
      <p>
        Each NFT gets a rarity rank. Its score is the sum over every trait type of (collection size ÷ how many NFTs share its value); a missing trait counts as &quot;None&quot;. Rank 1 is the
        rarest. Hidden mints show ranks after the reveal.
      </p>
    </>
  );
}

function Pool() {
  return (
    <>
      <p className="lead">Bonding-curve collections get more expensive as more are in circulation, and you can always sell back to the pool.</p>
      <h2>The price</h2>
      <Code>{`price = start × (1 + step × n)
n = NFTs bought on the curve and still in circulation`}</Code>
      <p>
        Example: start $5, step 2% → the 1st costs $5.00, the 11th $6.00, the 51st $10.00. Selling back lowers n, so the price comes back down. This is by design.
      </p>
      <h2>Where the money goes</h2>
      <ul>
        <li>Every curve purchase (mint or buy from the pool): half to the pool, half to the creator (or escrow for a Protected launch), plus the fee.</li>
        <li>Each NFT&apos;s half is recorded as its own pool row, so the pool can always pay for what it took in, whatever the token price does.</li>
      </ul>
      <h2>Selling back</h2>
      <p>
        Sell any curve NFT to the pool from its page or your wallet. You get the newest pool row&apos;s tokens minus the fee. The pool then sells that NFT to the next buyer at the curve
        price. Airdropped NFTs can&apos;t be sold back (nobody paid into the pool for them); list them on the marketplace instead.
      </p>
      <h2>Buying from the pool</h2>
      <p>NFTs the pool holds are for sale at the curve price, on the collection page, the NFT&apos;s own page, and counted on the Marketplace page.</p>
    </>
  );
}

function Dao() {
  return (
    <>
      <p className="lead">Holders of the DAO collection decide together what the community and its treasury do next.</p>
      <h2>Who can vote</h2>
      <p>Anyone holding an NFT from the DAO collection. NFTs you have listed on the Candybook marketplace still count for you.</p>
      <h2>Voting power</h2>
      <p>Each NFT is worth votes by its rarity rank in the collection:</p>
      <ul>
        <li>Top 1%: 5 votes</li>
        <li>Top 10%: 3 votes</li>
        <li>Top 30%: 2 votes</li>
        <li>Everyone else: 1 vote</li>
      </ul>
      <p>Power is fixed by a snapshot when a vote opens. Buying, selling or moving NFTs afterwards doesn&apos;t change that vote.</p>
      <h2>Voting is free</h2>
      <p>
        You vote by signing a short message with your wallet. It isn&apos;t a transaction and costs nothing. You can change your vote until it closes. Every vote is shown with its signed
        message, so anyone can check it.
      </p>
      <h2>Proposals</h2>
      <ul>
        <li>Holders with the minimum number of NFTs can propose: a yes/no question or a choice of up to 6 options. Abstain is always included.</li>
        <li>A proposal can ask the treasury to pay an amount in SOL or $CANDYBOOK to a wallet.</li>
        <li>The team checks new proposals for spam before voting opens. Votes run from 1 to 14 days.</li>
      </ul>
      <h2>Passing</h2>
      <p>
        A vote needs a quorum: enough of all snapshot votes taking part (Abstain counts toward it). A yes/no vote passes when For beats Against; a choice vote passes when one option
        has the most votes on its own.
      </p>
      <h2>Delegation</h2>
      <p>You can hand your votes to another wallet from My DAO, and take them back at any time. It applies from the next vote that opens.</p>
      <h2>Treasury</h2>
      <p>The treasury is a multisig wallet. Payments go out only for proposals that passed, and each one is linked on its proposal and on the Treasury page.</p>
    </>
  );
}

// ── Collectors ──

function Marketplace() {
  return (
    <>
      <h2>Listing</h2>
      <ul>
        <li>Set a price in USD ($0.50 to $1,000,000). Buyers pay it in $CANDYBOOK at the live price when they buy.</li>
        <li>Your NFT waits in the Candybook market wallet until it sells or you cancel; cancelling sends it straight back.</li>
        <li>Change the price any time without a transaction. List up to 10 at once.</li>
        <li>The creator&apos;s royalty comes out of the price. Royalties are always paid.</li>
      </ul>
      <h2>Third-party NFTs</h2>
      <ul>
        <li>
          NFTs from collections launched elsewhere can be listed too, if they belong to a verified on-chain collection: Metaplex Core, Metaplex Legacy, programmable NFTs
          (pNFTs) and compressed NFTs.
        </li>
        <li>Find them under Your NFTs on the Wallet page and list them from the NFT&apos;s page. The collection gets its own page on Candybook, marked Third-party, with listings, offers and stats.</li>
        <li>Royalties are read from each NFT on chain and paid to its creators on every sale.</li>
        <li>
          Some NFTs can&apos;t move while they&apos;re staked, locked or listed elsewhere, and some collections block transfers. Candybook checks every transaction before you sign it, so these
          stop with a message instead of failing.
        </li>
        <li>Third-party collections aren&apos;t reviewed by Candybook: check the collection address before you buy.</li>
      </ul>
      <h2>Buying</h2>
      <ul>
        <li>The buyer pays the price plus the fee (2.5%, or 1.5% for holders).</li>
        <li>
          <strong>Sweep</strong>: buy the cheapest listings of a collection, as many as you like, optionally under a max price.
        </li>
        <li>Filter listings by traits and sort by price or rarity.</li>
      </ul>
      <h2>Offers</h2>
      <ul>
        <li>
          <strong>On one NFT</strong>: the owner can accept.
        </li>
        <li>
          <strong>On a collection</strong>: any holder can accept with any NFT from it. Ask for as many NFTs as you like (up to the collection size); each holder who accepts sells you one.
        </li>
        <li>Your offer plus the fee is locked until it&apos;s accepted, you cancel, or it ends (after 1, 7 or 30 days). Whatever is left comes back automatically.</li>
        <li>Holders see offers they can accept under &quot;Offers for you&quot; on the Wallet page, and on the collection and NFT pages.</li>
        <li>Creators can&apos;t make collection offers on their own collection.</li>
      </ul>
      <h2>Stats</h2>
      <p>Each collection shows floor, top offer, listed count, volume, sales, a 30-day floor and volume chart, and its full activity. The Marketplace page logs every transaction.</p>
    </>
  );
}

function Costs() {
  return (
    <>
      <h2>Fees</h2>
      <Table
        head={['What', 'Fee', 'Paid by']}
        rows={[
          ['Mint', '2.5% of the price (1.5% for holders of $100+ of $CANDYBOOK)', 'Buyer, on top'],
          ['Marketplace sale / accepted offer', '2.5% / 1.5%', 'Buyer, on top'],
          ['Pool buy', '2.5% / 1.5%', 'Buyer, on top'],
          ['Pool sell-back', '2.5% / 1.5%', 'Seller, out of the payout'],
          ['Launch', '$10 in $CANDYBOOK', 'Creator'],
          ['API Builder / Pro', '$29 / $99 for 30 days', 'Developer'],
        ]}
      />
      <p>Every fee is split: half to the Candybook treasury, half burned.</p>
      <h2>The launch deposit (SOL)</h2>
      <Table
        head={['Part', 'What it covers', 'Comes back?']}
        rows={[
          ['Permanent storage', 'Every image and metadata file on Arweave', 'No'],
          ['Collection rent', 'The collection account', 'No (it stays yours)'],
          ['Candy Machine rent', 'Core (random) and Legacy', 'Yes, at close'],
          ['Merkle tree rent', 'Compressed', 'No (it holds the NFTs)'],
          ['Network fees', 'Every deploy and close transaction', 'No'],
          ['Buffer', '10% (at least 0.01 SOL) for price and fee swings', 'Yes, the unused part'],
        ]}
      />
      <p>The SOL amounts don&apos;t move with the SOL price (they&apos;re rent, storage and fees, priced in SOL). The review page shows the exact deposit for your collection.</p>
      <h2>For buyers</h2>
      <p>Minting costs the price + fee in $CANDYBOOK, plus the NFT&apos;s rent in SOL: about 0.003 (Core), 0.012 (Legacy), or just the network fee (Compressed).</p>
    </>
  );
}

function Verification() {
  return (
    <>
      <h2>Collections</h2>
      <p>
        On your collection&apos;s Dashboard, start verification: you get a one-time code. Post it from the X account set on the collection and paste the post&apos;s link. Candybook checks the
        post came from that account and adds the badge. Changing the collection&apos;s X account removes the badge until you verify again.
      </p>
      <h2>Profiles</h2>
      <p>
        On the Wallet page, enter your X username, post the code from that account and paste the link. Your name, picture and follower counts show on your profile and collections. Unlinking
        removes it; you&apos;d have to verify again.
      </p>
    </>
  );
}

// ── API ──

function ApiOverview({ L, site }) {
  return (
    <>
      <p className="lead">
        The Candybook API gives bots and apps the marketplace: collections, listings, offers, rarity, activity, pools and stats. On paid plans it also builds trades for your wallet to sign.
      </p>
      <h2>Base URL</h2>
      <Code>{`${site || 'https://candybook.fun'}/api/v1`}</Code>
      <h2>Authentication</h2>
      <p>
        Make a key on the <a href={`${site}/developers`}>Developers</a> page and send it with every request:
      </p>
      <Code>{`curl ${site || 'https://candybook.fun'}/api/v1/collections \\
  -H "x-api-key: cb_live_..."`}</Code>
      <p>
        <code>Authorization: Bearer cb_live_...</code> works too. Keys are shown once; keep them secret (anyone with it uses your limits, and on paid plans can build trades for your wallet,
        though only your wallet can sign them).
      </p>
      <h2>Plans and limits</h2>
      <Table
        head={['Plan', 'Price', 'Per minute', 'Per day', 'Trading', 'Keys']}
        rows={[
          ['Free', '$0', '20', '5,000', 'No', '2'],
          ['Builder', '$29 / 30 days', '120', '100,000', 'Yes', '5'],
          ['Pro', '$99 / 30 days', '600', '1,000,000', 'Yes', '10'],
        ]}
      />
      <p>Plans are bought on the Developers page in $CANDYBOOK. Buying the same plan again adds 30 days; moving up to Pro converts the days you have left.</p>
      <h2>Rate-limit headers</h2>
      <Table
        head={['Header', 'Meaning']}
        rows={[
          ['X-RateLimit-Limit', 'Requests allowed per minute on your plan'],
          ['X-RateLimit-Remaining', 'Left in the current minute'],
          ['X-RateLimit-Reset', 'Seconds until the oldest request leaves the window'],
          ['X-RateLimit-Daily-Limit / -Remaining', 'The daily allowance (resets 00:00 UTC)'],
          ['X-Plan', 'free, builder or pro'],
          ['Retry-After', 'On a 429: seconds to wait'],
        ]}
      />
      <h2>Abuse protection</h2>
      <p>Going over a limit returns 429. Back off and retry after Retry-After. If a key (or an address without a valid key) keeps going regardless, it&apos;s blocked automatically:</p>
      <ol>
        <li>First time: blocked for 15 minutes.</li>
        <li>Again within 7 days: blocked for 24 hours.</li>
        <li>A third time: banned until Candybook lifts it.</li>
      </ol>
      <h2>Errors</h2>
      <p>
        Errors return JSON: <code>{`{ "error": "message", "code": "CODE" }`}</code>.
      </p>
      <Table
        head={['Status', 'Code', 'Meaning']}
        rows={[
          ['400', 'BAD_REQUEST', 'Something in the request is wrong; the message says what.'],
          ['401', 'NO_KEY', 'Missing, wrong or revoked key.'],
          ['403', 'PLAN / BANNED', 'Trading needs Builder or Pro, or the key is banned.'],
          ['404', 'NOT_FOUND', 'No such endpoint, collection or NFT.'],
          ['429', 'RATE_LIMITED / BLOCKED', 'Over a limit, or blocked for repeatedly going over.'],
          ['500', 'SERVER_ERROR', 'Our side. Try again.'],
        ]}
      />
      <h2>Pagination</h2>
      <p>
        List endpoints take <code>page</code> (from 1) and <code>limit</code> (1-100, default 20) and return <code>total</code>.
      </p>
      <p>
        Every endpoint is in the <a href={L('api/reference')}>API reference</a>. Trading is explained in <a href={L('api/trading')}>Trading through the API</a>.
      </p>
      <Note>
        Building with an AI assistant? Give it <a href={`${site}/llms.txt`}>{`${site || ''}/llms.txt`}</a>: the whole API in one file. See <a href={L('api/ai')}>Build with AI</a>.
      </Note>
    </>
  );
}

function ApiTrading({ L, site }) {
  const base = `${site || 'https://candybook.fun'}/api/v1`;
  return (
    <>
      <p className="lead">On Builder and Pro, the trade endpoints build Solana transactions for the wallet that owns your API key. You sign them with that wallet and send them back.</p>
      <h2>The flow</h2>
      <ol>
        <li>
          Call a trade endpoint, e.g. <code>POST /tx/buy</code>. You get <code>{`{ id, transaction, summary }`}</code>: the transaction is base64, already signed by Candybook where needed.
        </li>
        <li>Sign it with your wallet&apos;s key (it&apos;s a versioned transaction; your wallet is the fee payer).</li>
        <li>
          Send it to <code>POST /tx/submit</code> with <code>{`{ id, signedTransaction }`}</code> within about a minute (the blockhash expires).
        </li>
      </ol>
      <p>
        Sweeps, bulk listings, the cart (<code>/tx/buy-many</code>), mints (<code>/tx/mint</code>, <code>/tx/mint-sweep</code>) and buy floor (<code>/tx/buy-floor</code>) return{' '}
        <code>{`{ batch: [{ id, transaction, summary }, ...] }`}</code>: sign and submit each one. Each call prepares up to 25; sign them together and submit them right away, then call again for more.
      </p>
      <Note>Trades always act for the wallet of the account that owns the key. To trade from a bot, sign in to Candybook once with that bot&apos;s wallet and make the key there.</Note>
      <h2>Example (Node.js)</h2>
      <Code>{`import { Keypair, VersionedTransaction } from '@solana/web3.js';
import bs58 from 'bs58';

const API = '${base}';
const KEY = process.env.CANDYBOOK_API_KEY;
const wallet = Keypair.fromSecretKey(bs58.decode(process.env.BOT_SECRET_KEY));

async function call(path, body) {
  const res = await fetch(API + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-api-key': KEY, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

// Buy the cheapest listing of a collection
const { listings } = await call('/collections/my-collection/listings?limit=1');
const prepared = await call('/tx/buy', { listingId: listings[0].id });

const tx = VersionedTransaction.deserialize(Buffer.from(prepared.transaction, 'base64'));
tx.sign([wallet]);
const done = await call('/tx/submit', {
  id: prepared.id,
  signedTransaction: Buffer.from(tx.serialize()).toString('base64'),
});
console.log('Bought:', done.signature);`}</Code>
      <h2>Good to know</h2>
      <ul>
        <li>The wallet needs a little SOL for network fees, and enough $CANDYBOOK for buys and offers. The API doesn&apos;t swap for you; buy $CANDYBOOK first.</li>
        <li>A listing or offer is held while a trade on it is being signed; others get &quot;busy&quot; until it lands or expires.</li>
        <li>
          Prepared transactions you never submit are dropped automatically. If you send one yourself instead of through <code>/tx/submit</code>, Candybook finds it on chain and records
          it.
        </li>
        <li>
          Every prepare and submit counts as one request. See the <a href={L('api/reference')}>reference</a> for every trade endpoint.
        </li>
      </ul>
    </>
  );
}

function ApiReference({ site }) {
  const api = `${site || 'https://candybook.fun'}/api/v1`;
  const groups = [];
  for (const r of ROUTES) {
    let g = groups.find((x) => x.name === r.group);
    if (!g) groups.push((g = { name: r.group, routes: [] }));
    g.routes.push(r);
  }
  return (
    <>
      <p className="lead">
        All endpoints are under <code>/api/v1</code> and need an <code>x-api-key</code> header. Endpoints marked <span className="pill-s">Builder / Pro</span> are for paid plans.
      </p>
      <Code>{`export CANDYBOOK_API=${site || 'https://candybook.fun'}/api
export KEY=cb_live_...`}</Code>
      <div className="api-toc">
        {groups.map((g) => (
          <div key={g.name}>
            <p className="label">{g.name}</p>
            {g.routes.map((r) => (
              <a key={r.method + r.path} href={`#${anchor(r)}`}>
                <span className={`method ${r.method.toLowerCase()}`}>{r.method}</span> {r.path}
              </a>
            ))}
          </div>
        ))}
      </div>
      {groups.map((g) => (
        <section key={g.name}>
          <h2>{g.name}</h2>
          {g.routes.map((r) => (
            <div key={r.method + r.path} className="api-endpoint card" id={anchor(r)}>
              <p className="api-line">
                <span className={`method ${r.method.toLowerCase()}`}>{r.method}</span> <code>{r.path}</code>
                <CopyButton text={`${api}${r.path}`} label={`Copy ${r.method} ${r.path} URL`} />
                {r.trade && <span className="pill-s">Builder / Pro</span>}
              </p>
              <p>{r.summary}</p>
              {r.returns && (
                <p className="note small">
                  <strong>Returns:</strong> <code>{r.returns}</code>
                </p>
              )}
              {r.params?.length > 0 && (
                <Table
                  head={['Parameter', 'In', 'Type', 'Description']}
                  rows={r.params.map((p) => [
                    <code key="n">
                      {p.name}
                      {p.required ? '' : '?'}
                    </code>,
                    p.in,
                    p.type,
                    p.desc,
                  ])}
                />
              )}
              <Code>{example(r)}</Code>
            </div>
          ))}
        </section>
      ))}
    </>
  );
}

const anchor = (r) => `${r.method}-${r.path}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-+$/, '');

function example(r) {
  const path = r.path.replace(':slug', 'my-collection').replace(':address', '<nft address>').replace(':wallet', '<wallet>');
  if (r.method === 'GET') return `curl "$CANDYBOOK_API/v1${path}" -H "x-api-key: $KEY"`;
  const body = Object.fromEntries((r.params ?? []).filter((p) => p.in === 'body' && p.required).map((p) => [p.name, p.type === 'number' ? 10 : p.type === 'integer' ? 1 : p.type === 'array' ? [] : p.type === 'object' ? {} : '...']));
  return `curl -X POST "$CANDYBOOK_API/v1${path}" \\\n  -H "x-api-key: $KEY" -H "content-type: application/json" \\\n  -d '${JSON.stringify(body)}'`;
}

function ApiAi({ site }) {
  const s = site || 'https://candybook.fun';
  return (
    <>
      <p className="lead">Want to build a bot, a dashboard or an app on Candybook without reading every endpoint? Give your AI assistant the API in one link.</p>
      <h2>The files</h2>
      <Table
        head={['Link', 'What it is']}
        rows={[
          [<a key="l" href={`${s}/llms.txt`}>{`${s}/llms.txt`}</a>, 'The whole API as one plain-text guide: auth, limits, errors, the trading flow, a client example, every endpoint with its parameters and response.'],
          [<a key="o" href={`${s}/openapi.json`}>{`${s}/openapi.json`}</a>, 'OpenAPI 3.1 spec, for code generators, Postman, and AI tools that import specs.'],
        ]}
      />
      <p>Both are generated from the same list the API runs on, so they&apos;re always up to date.</p>
      <h2>Example prompt</h2>
      <Code>{`Read ${s}/llms.txt and build me a Node.js script that watches
the floor price of the Candybook collection "my-collection" every
minute and prints when it drops below $5. Respect the rate-limit
headers and Retry-After. My API key is in CANDYBOOK_API_KEY.`}</Code>
      <h2>Tips</h2>
      <ul>
        <li>If your assistant can&apos;t open links, open llms.txt yourself and paste it into the chat.</li>
        <li>Keep your API key and wallet key in environment variables; don&apos;t paste them into a chat.</li>
        <li>For trading bots, ask the assistant to sign with your wallet and submit within a minute, as llms.txt explains.</li>
      </ul>
    </>
  );
}

function Faq({ L }) {
  return (
    <>
      <h3>Why is everything paid in $CANDYBOOK?</h3>
      <p>Every payment supports the token: half of each fee is burned. Prices are set in USD so they stay stable, and converted at the live price when you pay.</p>
      <h3>I don&apos;t have $CANDYBOOK. Can I still mint?</h3>
      <p>Yes. Candybook swaps a little SOL from your wallet for exactly what you need, in the same flow.</p>
      <h3>Why can&apos;t I see my NFTs in my wallet app?</h3>
      <p>On test networks most wallets hide NFTs. On mainnet, new collections can land in a wallet&apos;s &quot;hidden&quot; or spam section at first; unhide them there.</p>
      <h3>Why did the bonding-curve price go down?</h3>
      <p>
        NFTs were sold back to the pool, which lowers how many are in circulation. See <a href={L('pool')}>Bonding curve and pool</a>.
      </p>
      <h3>When do I get my launch deposit back?</h3>
      <p>When the mint closes (sold out, the last phase ends, or you end it). The unused part comes back automatically, with the Candy Machine rent where there is one.</p>
      <h3>Can I get an API key for free?</h3>
      <p>
        Yes. The free plan has every read endpoint, at 20 requests a minute. See the <a href={L('api')}>API</a>.
      </p>
    </>
  );
}

export const DOCS = [
  { slug: '', group: 'Getting started', title: 'Welcome to Candybook', description: 'Candybook docs: launching, minting, the marketplace, pools and the API.', Body: Intro },
  { slug: 'getting-started', group: 'Getting started', title: 'Getting started', description: 'Sign in, get $CANDYBOOK and find your way around Candybook.', Body: GettingStarted },
  { slug: 'costs', group: 'Getting started', title: 'Costs and fees', description: 'Every fee on Candybook and what a launch costs.', Body: Costs },
  { slug: 'launching', group: 'Creators', title: 'Launch a collection', description: 'Zip format, NFT standards, pricing, phases, Protected launches and costs.', Body: Launching },
  { slug: 'verification', group: 'Creators', title: 'Verification', description: 'Verify collections and profiles with X.', Body: Verification },
  { slug: 'minting', group: 'Collectors', title: 'Minting and rarity', description: 'How minting works on Candybook, and how rarity is ranked.', Body: Minting },
  { slug: 'marketplace', group: 'Collectors', title: 'Marketplace', description: 'List, buy, offers, collection offers, sweeps and royalties.', Body: Marketplace },
  { slug: 'pool', group: 'Collectors', title: 'Bonding curve and pool', description: 'How curve prices work and how selling back to the pool works.', Body: Pool },
  { slug: 'dao', group: 'Collectors', title: 'DAO', description: 'How the holder DAO works: voting power, free signature votes, proposals, delegation and the treasury.', Body: Dao },
  { slug: 'api', group: 'API', title: 'API overview', description: 'Authentication, plans, rate limits, errors and abuse protection.', Body: ApiOverview },
  { slug: 'api/trading', group: 'API', title: 'Trading through the API', description: 'Build, sign and submit marketplace trades from a bot.', Body: ApiTrading },
  { slug: 'api/reference', group: 'API', title: 'API reference', description: 'Every Candybook API endpoint, with parameters and examples.', Body: ApiReference },
  { slug: 'api/ai', group: 'API', title: 'Build with AI', description: 'Give your AI assistant the whole Candybook API in one link: llms.txt and openapi.json.', Body: ApiAi },
  { slug: 'faq', group: 'Help', title: 'FAQ', description: 'Common questions about Candybook.', Body: Faq },
];

export const findDoc = (slug) => DOCS.find((d) => d.slug === slug) ?? null;
