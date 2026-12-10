import { ROUTES } from './api-v1';

/*
 * Machine-readable descriptions of the public API, generated from the route list in lib/api-v1.js:
 *   /llms.txt      plain-text guide an AI assistant can read and build from
 *   /openapi.json  OpenAPI 3.1 spec (for code generators, Postman, AI tools)
 */

const PLANS = `| Plan | Price | Per minute | Per day | Trading |
|---|---|---|---|---|
| Free | $0 | 20 | 5,000 | no |
| Builder | $29 / 30 days | 120 | 100,000 | yes |
| Pro | $99 / 30 days | 600 | 1,000,000 | yes |`;

function paramLine(p) {
  return `  - \`${p.name}\` (${p.in}, ${p.type}${p.required ? ', required' : ''}): ${p.desc}`;
}

export function llmsText(site) {
  const base = `${site}/api/v1`;
  const groups = [];
  for (const r of ROUTES) {
    let g = groups.find((x) => x.name === r.group);
    if (!g) groups.push((g = { name: r.group, routes: [] }));
    g.routes.push(r);
  }
  const endpoints = groups
    .map(
      (g) =>
        `### ${g.name}\n\n` +
        g.routes
          .map(
            (r) =>
              `#### ${r.method} ${r.path}${r.trade ? ' (Builder / Pro only)' : ''}\n${r.summary}\n` +
              (r.params?.length ? `Parameters:\n${r.params.map(paramLine).join('\n')}\n` : '') +
              (r.returns ? `Returns: ${r.returns}\n` : '')
          )
          .join('\n')
    )
    .join('\n');

  return `# Candybook API

> Candybook is an NFT launchpad and marketplace on Solana. Every payment is made in the $CANDYBOOK token at the live USD price. This API gives read access to collections, listings, offers, rarity, activity and bonding-curve pools, and (on paid plans) builds marketplace transactions for the API key owner's wallet to sign.

This file is written for AI assistants and code generators. Everything needed to build against the API is below.

- Base URL: ${base}
- OpenAPI spec: ${site}/openapi.json
- Human docs: ${(process.env.NEXT_PUBLIC_DOCS_URL || `${site}/docs`).replace(/\/$/, '')}/api
- Get a key: ${site}/developers (free plan available)

## Authentication

Send the key in every request: \`x-api-key: cb_live_...\` (or \`Authorization: Bearer cb_live_...\`). Keys are secret: never put them in browser code or public repos.

## Plans and rate limits

${PLANS}

Every response has \`X-RateLimit-Limit\`, \`X-RateLimit-Remaining\`, \`X-RateLimit-Reset\` (seconds), \`X-RateLimit-Daily-Limit\`, \`X-RateLimit-Daily-Remaining\` and \`X-Plan\` headers.
Over a limit: HTTP 429 with \`Retry-After\` (seconds). Clients MUST wait Retry-After and back off. A key or IP that keeps sending after 429s is blocked automatically for 15 minutes, then 24 hours, then banned.

## Errors

JSON body \`{ "error": "human message", "code": "CODE" }\`. Codes: BAD_REQUEST (400), NO_KEY (401), PLAN (403, trading needs Builder/Pro), BANNED (403), NOT_FOUND (404), RATE_LIMITED (429), BLOCKED (429), SERVER_ERROR (500).

## Conventions

- Prices are in USD (\`usd\`, \`floorUsd\`, ...). Payments settle in $CANDYBOOK at the live price; \`tokens\` fields are formatted token amounts.
- Collections are addressed by \`slug\` (the part after /c/ in a collection page URL). NFTs and wallets by their Solana base58 address.
- List endpoints take \`page\` (from 1) and \`limit\` (1-100, default 20). Most return \`total\`; activity returns \`pages\` and \`rows\`.
- Fees: 2.5% on purchases (1.5% if the buyer holds $100+ of $CANDYBOOK), paid on top by the buyer; creator royalties come out of the sale price.

## Trading flow (Builder / Pro)

1. POST a trade endpoint (e.g. /tx/buy). Response: \`{ id, transaction, summary }\` where \`transaction\` is a base64 Solana versioned transaction, already signed by Candybook where needed. Sweeps, multi-listings, the cart (/tx/buy-many), mints and buy-floor return \`{ batch: [{ id, transaction, summary }] }\` (up to 25 per call: call again for more). Sign a batch with your wallet's signAllTransactions and submit them right away.
2. Deserialize with \`VersionedTransaction.deserialize(Buffer.from(transaction, 'base64'))\`, sign with the wallet that owns the API key's Candybook account (it is the fee payer), serialize to base64.
3. POST /tx/submit with \`{ id, signedTransaction }\` within about 60 seconds (the blockhash expires). Response: \`{ signature, asset }\`.
4. Trades always act for the API key owner's wallet. The wallet needs SOL for network fees and enough $CANDYBOOK for buys and offers; the API does not swap.
5. While a trade is being signed, its listing / offer / pool NFT shows \`busy: true\` to others.

Minimal Node.js client:

\`\`\`js
import { Keypair, VersionedTransaction } from '@solana/web3.js';
import bs58 from 'bs58';

const API = '${base}';
const KEY = process.env.CANDYBOOK_API_KEY;
const wallet = Keypair.fromSecretKey(bs58.decode(process.env.WALLET_SECRET_KEY));

async function call(path, body) {
  for (;;) {
    const res = await fetch(API + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-api-key': KEY, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 429) {
      await new Promise((r) => setTimeout(r, Number(res.headers.get('retry-after') || 5) * 1000));
      continue;
    }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    return data;
  }
}

async function signAndSubmit(prepared) {
  const tx = VersionedTransaction.deserialize(Buffer.from(prepared.transaction, 'base64'));
  tx.sign([wallet]);
  return call('/tx/submit', { id: prepared.id, signedTransaction: Buffer.from(tx.serialize()).toString('base64') });
}

// Example: buy the cheapest listing in a collection
const { listings } = await call('/collections/my-collection/listings?limit=1');
console.log(await signAndSubmit(await call('/tx/buy', { listingId: listings[0].id })));
\`\`\`

## Endpoints

${endpoints}`;
}

const pathOf = (p) => p.replace(/:(\w+)/g, '{$1}');
const schemaType = (t) =>
  t === 'integer' ? { type: 'integer' } : t === 'number' ? { type: 'number' } : t === 'array' ? { type: 'array', items: { type: 'object' } } : t === 'object' ? { type: 'object' } : { type: 'string' };

export function openapi(site) {
  const paths = {};
  for (const r of ROUTES) {
    const params = (r.params ?? []).filter((p) => p.in !== 'body').map((p) => ({ name: p.name, in: p.in, required: Boolean(p.required || p.in === 'path'), description: p.desc, schema: schemaType(p.type) }));
    const body = (r.params ?? []).filter((p) => p.in === 'body');
    const op = {
      operationId: `${r.method.toLowerCase()}${r.path.replace(/[:/-](\w)/g, (_m, c) => c.toUpperCase()).replace(/\W/g, '')}`,
      tags: [r.group],
      summary: r.summary,
      description: `${r.trade ? 'Builder / Pro plans only. ' : ''}Returns: ${r.returns ?? 'JSON'}`,
      parameters: params,
      responses: {
        200: { description: r.returns ?? 'OK', content: { 'application/json': { schema: { type: 'object' } } } },
        400: { $ref: '#/components/responses/Error' },
        401: { $ref: '#/components/responses/Error' },
        403: { $ref: '#/components/responses/Error' },
        404: { $ref: '#/components/responses/Error' },
        429: { $ref: '#/components/responses/Error' },
      },
    };
    if (body.length) {
      op.requestBody = {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: body.filter((p) => p.required).map((p) => p.name),
              properties: Object.fromEntries(body.map((p) => [p.name, { ...schemaType(p.type), description: p.desc }])),
            },
          },
        },
      };
    }
    (paths[pathOf(r.path)] ??= {})[r.method.toLowerCase()] = op;
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'Candybook API',
      version: '1.0.0',
      description: `Marketplace data and trading for Candybook, the Solana NFT launchpad. Plain-text guide for AI assistants: ${site}/llms.txt`,
    },
    servers: [{ url: `${site}/api/v1` }],
    security: [{ apiKey: [] }],
    components: {
      securitySchemes: { apiKey: { type: 'apiKey', in: 'header', name: 'x-api-key' } },
      responses: {
        Error: {
          description: 'Error',
          content: { 'application/json': { schema: { type: 'object', properties: { error: { type: 'string' }, code: { type: 'string' } }, required: ['error', 'code'] } } },
        },
      },
    },
    paths,
  };
}
