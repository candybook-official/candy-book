# Going live on mainnet

A checklist for moving Candybook from devnet to mainnet. Work through it top to bottom on the VPS.
Nothing on devnet carries over: devnet collections, NFTs, tokens and wallets stay on devnet.

## 1. Before the switch

- [ ] **Token launched.** $CANDYBOOK is live on pump.fun and you have its contract address (CA).
- [ ] **Fresh database.** Use a new, empty database for mainnet (e.g. `candybook_main`) so devnet
      collections, mints and listings don't show up. Create it and its user in MySQL, then run
      `npm run migrate` against it.
- [ ] **Fresh server wallets.** Run `npm run wallets` and save the six keys somewhere safe offline
      (password manager or encrypted backup). Never reuse devnet keys and never commit them.
      - `SERVER_SIGNER` co-signs mints
      - `TREASURY` receives half of every fee
      - `ESCROW` holds Protected launch creator shares
      - `POOL` holds the bonding-curve pool tokens and NFTs
      - `DEPLOYER` pays to deploy launches and Arweave storage (creators repay it in their launch payment)
      - `MARKET` holds listed NFTs and offer tokens
- [ ] **Fund the deployer.** Send it about 2–3 SOL so the first launches can deploy. It's refilled by
      each launch payment; the admin Overview warns when it drops below 0.5 SOL. The other wallets
      need no SOL: users pay every network fee.
- [ ] **Mainnet RPC.** A paid Helius (or similar) mainnet URL with DAS support.
- [ ] **Price API.** A Solana Tracker API key (live prices), and optionally a Jupiter API key.
- [ ] **Privy.** In the Privy dashboard, add the production domain to allowed origins, and check the
      X / email login settings and the Solana wallet connectors for mainnet.
- [ ] **twitterapi.io key** for the verified badge.
- [ ] **Bunny CDN** storage zone and pull zone for the production domain.

## 2. `.env.local` on the VPS

Change these from their devnet values:

```
NEXT_PUBLIC_SITE_URL=https://your-domain
NEXT_PUBLIC_SOLANA_CLUSTER=mainnet
NEXT_PUBLIC_TOKEN_CA=<mainnet $CANDYBOOK CA>
SOLANA_RPC_URL=https://mainnet.helius-rpc.com/?api-key=...
DAS_RPC_URL=                       # empty = use SOLANA_RPC_URL (fine for Helius)
PRICE_MODE=live
SOLANA_TRACKER_API_KEY=...
DB_NAME=candybook_main
SERVER_SIGNER_SECRET_KEY=...       # the six fresh mainnet keys
TREASURY_SECRET_KEY=...
ESCROW_SECRET_KEY=...
POOL_SECRET_KEY=...
DEPLOYER_SECRET_KEY=...
MARKET_SECRET_KEY=...
ADMIN_WALLETS=<your wallet>,<other admin wallets>
TWITTERAPI_IO_KEY=...
```

What changes by itself once `NEXT_PUBLIC_SOLANA_CLUSTER=mainnet`:

- Wallet buys and sells go through the real market (pump.fun curve, then PumpSwap / Jupiter) instead
  of the devnet test treasury.
- NFT files are stored on Arweave mainnet through Irys (permanent, paid from the deployer).
- Solscan links drop `?cluster=devnet`, and Privy signs on Solana mainnet.

## 3. Build and start

```
npm ci
npm run migrate
npm run build
```

Restart the app (pm2 or however it runs). The background launch worker starts with it
(`LAUNCH_WORKER=on`); run it in exactly one process.

## 4. Smoke test with small amounts

Use a real wallet with a little SOL and $CANDYBOOK:

- [ ] Sign in with Phantom, and with X or email (Privy wallet); open the wallet page; buy and sell a small amount.
- [ ] Check the fee: 2.5%, or 1.5% with $100+ of $CANDYBOOK, half to the treasury and half burned.
- [ ] Launch a tiny Core collection (3–5 NFTs, Buyers pick, bonding curve, Protected), mint one, and
      sell one back to the pool.
- [ ] Launch a tiny Legacy collection and mint one (Candy Machine path).
- [ ] List an NFT, change its price, buy it from another wallet; make and accept an offer.
- [ ] Get a collection verified through X.
- [ ] In `/admin`, check the Overview numbers, server wallet balances and Logs.
- [ ] End the test mints and check the deposit refund and the escrow releases.

## 5. After launch

- **Watch:** `/admin` → Launches for stuck deploys (use "Retry now") and Logs (Failures only) daily
  for the first week.
- **Treasury:** move the TREASURY wallet's tokens out to cold storage now and then.
- **Fees:** change them in `/admin` → Settings; changes apply within 30 seconds and are recorded in
  Admin history.
- **Backups:** back up the database daily (`mysqldump`), and keep `.env.local` backed up offline.
