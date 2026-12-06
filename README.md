<div align="center">

<img src="app/icon.svg" alt="Candybook" width="120" height="120" />

# Candybook

**The sweetest NFT launchpad and marketplace on Solana.**
Launch a collection, mint, trade and sweep, with every payment in **$CANDYBOOK**.

[Website](https://www.candybook.fun) · [Docs](https://docs.candybook.fun) · [API reference](https://docs.candybook.fun/api/reference) · [Build with AI](https://docs.candybook.fun/api/ai)

[![X](https://img.shields.io/badge/@candybookfun-000000?style=for-the-badge&logo=x&logoColor=white)](https://x.com/candybookfun) [![Discord](https://img.shields.io/badge/Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.gg/bdrMb4jbUq)

![Next.js](https://img.shields.io/badge/Next.js_16-000000?style=for-the-badge&logo=nextdotjs&logoColor=white)
![Solana](https://img.shields.io/badge/Solana-9945FF?style=for-the-badge&logo=solana&logoColor=white)
![Metaplex](https://img.shields.io/badge/Metaplex-FF8FC2?style=for-the-badge&logoColor=3A2140)
![MySQL](https://img.shields.io/badge/MySQL_8.4-4479A1?style=for-the-badge&logo=mysql&logoColor=white)
![Privy](https://img.shields.io/badge/Privy-7FE3C4?style=for-the-badge&logoColor=3A2140)

</div>

---

## 🍬 What is Candybook?

Candybook is a full NFT platform on Solana: a **launchpad** for creators, a **marketplace** for
collectors, and a **public API** for bots and apps. Prices are set in USD and paid in $CANDYBOOK at
the live price. If a wallet is short, the app buys the tokens with SOL first, in the same flow.

Every fee is split **half to the treasury, half burned**, so activity on the platform burns $CANDYBOOK.

## ✨ Features

### 🚀 Launchpad
- **Upload a zip, get a live mint.** Images and metadata are checked, stored on Bunny CDN and Arweave
  (Irys), and the Candy Machine is deployed for you by a background worker.
- **Three NFT standards:** Metaplex Core, Metaplex Legacy (Token Metadata) and Compressed (Bubblegum).
- **Two ways to price:** a fixed price per phase, or a **bonding curve** where each NFT costs a little more
  than the last.
- **Mint phases** (up to 10, can overlap): their own time, price, wallet limit and supply. Each phase is
  open to everyone, an allowlist, holders of an NFT collection, or $CANDYBOOK holders.
- **Random or buyers pick:** buyers get a random NFT, or choose the exact one they want.
- **Hidden mints + reveal**, **split payouts** (up to 4 wallets), **referral links**, **airdrops**,
  **holder snapshots** and an **embeddable mint card**.
- **Protected launches:** the creator's share sits in escrow and is paid out in two halves, at the end of
  the mint and 14 days later.
- **Verified badge** through a post on X.
- Creators pay the real on-chain costs up front; rent and unused SOL are refunded when the mint closes.

### 🛒 Marketplace
- List, delist, change price and **list many at once**.
- **Offers** on single NFTs and **collection offers**, with accept and cancel.
- **Sweep:** buy up to 10 at once from holders' listings, from the pool, or straight from the mint.
  Filter by traits, pick the order (cheapest, rarest, newest, random) and set a max price.
- **Trait filters** on every grid, **rarity ranks**, price charts, floor, volume and activity feeds.

### 🌀 Bonding curve and pool
- Half of every curve mint goes into the collection's **pool**; holders can **sell back** to it any time,
  and anyone can **buy from it** at the curve price.
- The pool only pays out tokens it actually received, whatever the token price does.

### 🔌 Public API
- REST API at `/api/v1` for collections, listings, offers, rarity, activity, pools and stats, plus
  **trade endpoints** that build transactions for your wallet to sign.
- Three plans (Free, Builder, Pro) with rate limits and automatic bans for abuse.
- Machine-readable specs at [`/llms.txt`](https://www.candybook.fun/llms.txt) and
  [`/openapi.json`](https://www.candybook.fun/openapi.json), so an AI assistant can build on it.

### 🛡️ Admin
- Overview of the server wallets, collections (feature, verify, suspend), launches, transaction logs,
  API usage and bans, fee settings and a full admin history.
- **Site mode:** switch between coming soon and the full site, and preview the full site in your own
  browser while visitors see coming soon.

## 💸 Fees

| What | Fee |
|---|---|
| Mints and marketplace trades | **2.5%**, or **1.5%** when the wallet holds $100+ of $CANDYBOOK (checked live) |
| Launching a collection | **$10** in $CANDYBOOK, plus the real on-chain costs (storage, rent, network fees) |
| Where fees go | Half to the treasury, half burned |

Admins can change the fees from the admin panel.

## 🧱 NFT standards

| Standard | How it mints | Good to know |
|---|---|---|
| **Metaplex Core** (default) | Core Candy Machine + Candy Guard | Cheapest regular NFTs, about 0.003 SOL rent per mint |
| **Metaplex Legacy** | Candy Machine v3 (Token Metadata) + lookup table | Classic NFTs, about 0.012 SOL per mint |
| **Compressed** | Bubblegum v2 into a Core collection | Almost free per mint; the creator pays for the tree up front |

## 🛠️ Tech stack

| Layer | Tools |
|---|---|
| App | Next.js 16 (App Router, Turbopack, `proxy.js`), React |
| Sign-in and wallets | Privy (X, email, Solana wallets, embedded wallets) |
| Chain | Solana web3.js, Umi, Metaplex Core / Candy Machine / Token Metadata / Bubblegum |
| Swaps and prices | Jupiter, pump.fun, Solana Tracker |
| Storage | Arweave via Irys, Bunny CDN |
| Database | MySQL 8.4 |
| Index | Helius RPC + DAS |

## 📁 Project layout

```
app/            pages and API routes (/api/v1 is the public API)
components/     UI (collection page, marketplace, create wizard, admin, docs)
lib/            server code: mints, market, pool, launches, payments, API, rarity
lib/standards/  Legacy and Compressed specifics
migrations/     SQL migrations, applied in order by npm run migrate
scripts/        migrations, server wallets, devnet test token, featured drops
docs/           MAINNET.md, the go-live checklist
tests/          fee maths, token maths and zip checks
proxy.js        docs host, coming-soon mode
instrumentation.js  starts the background worker (launches, refunds, trade settlement)
```

## 🚀 Getting started

**You need:** Node.js 20.9+, MySQL 8.4, a Helius API key and a Privy app.

1. **Create the database**

   ```sql
   CREATE DATABASE candybook CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   CREATE USER 'candybook'@'localhost' IDENTIFIED BY 'choose-a-password';
   GRANT ALL ON candybook.* TO 'candybook'@'localhost';
   ```

2. **Configure and install**

   ```bash
   cp .env.example .env.local   # fill in the DB, Helius and Privy values
   npm install
   npm run migrate
   npm run wallets              # paste the printed keys into .env.local
   ```

3. **Get a devnet token.** Fund the DEPLOYER address with devnet SOL from
   [faucet.solana.com](https://faucet.solana.com), then:

   ```bash
   npm run devnet-token -- <your-wallet-address>
   ```

   Put the printed address in `TOKEN_CA`.

4. **Run it**

   ```bash
   npm run dev
   ```

   Open http://localhost:3000. A new database starts in coming-soon mode: sign in at `/admin` with a
   wallet from `ADMIN_WALLETS` and open the full site from the **Site** tab.

`.env.example` explains every setting.

## 📜 Commands

| Command | What it does |
|---|---|
| `npm run dev` | Local dev server |
| `npm run build` / `npm start` | Production build / run (`PORT`, default 3000) |
| `npm run migrate` | Apply new files in `migrations/` |
| `npm run wallets` | Generate the server wallets |
| `npm run devnet-token` | Create a devnet stand-in for $CANDYBOOK |
| `npm run feature -- <slug>` | Feature a collection (`off` to remove, `list` to see all) |
| `npm test` | Run the tests |

`NEXT_PUBLIC_*` values are baked in at build time, so rebuild after changing them.

## 🌐 Going live

[`docs/MAINNET.md`](docs/MAINNET.md) is the checklist for moving from devnet to mainnet: fresh database,
fresh server wallets, funding, mainnet RPC, live prices and a test run with small amounts before opening
the site.

Updating a running server:

```bash
git pull && npm ci && npm run migrate && npm run build && pm2 restart candybook --update-env
```

## 🔐 Security

- Server wallet keys and API secrets live only in `.env.local`, which is never committed.
- Every trade is built on the server, signed by the user's wallet and settled idempotently, so a retry
  never pays twice. Stale trades are cleaned up automatically.
- Found a security issue? Please report it privately on our [Discord](https://discord.gg/bdrMb4jbUq) instead of opening a public issue.

<div align="center">

---

Made with 🍬 for Solana · [candybook.fun](https://www.candybook.fun) · [X](https://x.com/candybookfun) · [Discord](https://discord.gg/bdrMb4jbUq)

</div>
