import { createHash, createHmac, randomBytes } from 'node:crypto';
import { generateSigner, publicKey, some, none, dateTime } from '@metaplex-foundation/umi';
import { createCollection, fetchCollection, removeCollectionPlugin, ruleSet, updateCollection, updateV1 } from '@metaplex-foundation/mpl-core';
import {
  addConfigLines,
  create as createCandyMachine,
  deleteCandyGuard,
  deleteCandyMachine,
  fetchCandyMachine,
  findCandyGuardPda,
  mintV1,
} from '@metaplex-foundation/mpl-core-candy-machine';
import { query } from './db';
import { bunnyPut } from './bunny';
import { inspectCollectionZip, openZip } from './zip.mjs';
import { arweaveGateway, fundIrys, irysSign, irysUpload, irysUploadSigned, quoteSizes } from './irys';
import { deployerDelta, getUmi, getLegacyUmi, sendDeployerTx, deployerTxFee, umiSigner } from './umi';
import { deployerKeypair, escrowKeypair, poolKeypair, serverSignerKeypair, treasuryPublicKey } from './keys';
import { PublicKey, SystemProgram } from '@solana/web3.js';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { getTokenMeta } from './token-market';
import { buildTransaction, getConnection, payOnce, tokenProgramId } from './solana';
import { pickItem, serverPicks } from './items';
import * as legacy from './standards/legacy';
import * as compressed from './standards/compressed';
import * as coreDirect from './standards/core';
import { removeUpload } from './uploads';
import { hiddenName, getPayouts, purgeUnpaid, settleStaleLaunchPayments } from './collections';
import { settleStaleMints } from './mint';
import { settleStalePoolTrades } from './pool';
import { settleStaleTrades } from './market';
import { settleStaleAirdropPayments } from './airdrops';
import { settleStalePlanPayments } from './api-keys';
import { flushUsage } from './api-gate';
import { txLog } from './tx-log';
import { escrowTick } from './escrow';
import { expireOffersTick, snapshotTick } from './market-jobs';
import { auctionsTick } from './auctions';

/*
 * Background jobs for launches, one step at a time (started from instrumentation.js):
 *   CHECKING   check the zip, save the items, cover/banner/preview to Bunny            -> READY | INVALID
 *   PAID       fund storage from the creator's deposit                                  -> UPLOADING
 *   UPLOADING  images to Bunny + storage, metadata to storage (batches)                 -> DEPLOYING
 *   DEPLOYING  Core collection, Candy Machine + Candy Guard, config lines (batches)     -> LIVE
 *   LIVE       sold out or past the last phase                                          -> ENDING
 *   ENDING     reveal (hidden mints), delete Candy Machine + Guard (rent back),
 *              collection to the creator, refund                                        -> CLOSED
 * Side jobs: airdrops (server mints to a list, creator-paid) and reveals (hidden mints).
 * Every step can be repeated safely: it checks what's already done (DB + on-chain) first.
 */

const PREVIEW_COUNT = 12;
const UPLOAD_BATCH = 500; // items looked at per round
const ROUND_BYTES = 96 * 1024 * 1024; // image bytes held in memory per round
const UPLOAD_CONCURRENCY = 20; // CDN uploads and zip reads at once
const BUNDLE_BYTES = 16 * 1024 * 1024; // storage bundle size
const BUNDLE_ITEMS = 100; // NFTs per storage bundle (image + metadata each)
const BUNDLE_CONCURRENCY = 3; // storage bundles at once
const LINE_TXS_PER_TICK = 12; // config-line transactions sent at once
const REVEAL_PER_TX = 2;
const AUTHORITY_PER_TX = 4;
const REVEAL_TXS_PER_TICK = 8;
const AIRDROPS_PER_TICK = 5;
const ABANDONED_DAYS = 30; // unpaid collections left untouched this long are deleted

const ext = (entry) => entry.split('.').pop().toLowerCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function setStatus(id, fields) {
  const keys = Object.keys(fields);
  await query(`UPDATE collections SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...keys.map((k) => fields[k]), id]);
}

async function addSpent(id, delta) {
  // delta is the deployer's balance change: negative when it paid, positive when rent came back.
  await query('UPDATE collections SET spent_lamports = spent_lamports + ? WHERE id = ?', [(-BigInt(delta)).toString(), id]);
}

/*
 * Deploy transactions are retried after a timeout. If one actually landed after we stopped waiting,
 * its rent was never counted, and the refund at close would hand it out again (the Candy Machine's rent
 * comes back to the deployer then). Each account-creating step is marked paid when counted; a step
 * found already done but never marked is counted from the account's balance instead.
 * (Only for launches paid after this was added: older ones counted every step already.)
 */
async function markPaid(c, quote, key) {
  quote.paid = { ...(quote.paid ?? {}), [key]: true };
  await saveQuote(c.id, quote);
}

async function chargeIfMissed(c, quote, key, addresses, fixedLamports = null) {
  if (!quote.trackPaid || quote.paid?.[key]) return;
  let lamports = fixedLamports != null ? BigInt(fixedLamports) : 0n;
  if (fixedLamports == null) {
    for (const a of addresses.filter(Boolean)) {
      const info = await getConnection().getAccountInfo(new PublicKey(a), 'confirmed').catch(() => null);
      lamports += BigInt(info?.lamports ?? 0);
    }
  }
  await addSpent(c.id, -(lamports + 10_000n));
  await markPaid(c, quote, key);
  await txLog({ kind: 'LAUNCH', refId: c.id, stage: `late-${key}`, ok: true, message: `Counted ${lamports} lamports of rent for a ${key} step that landed after a timeout` });
}

async function exists(address) {
  if (!address) return false;
  return getUmi().rpc.accountExists(publicKey(address), { commitment: 'confirmed' });
}

async function mapLimit(items, limit, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const item = items[i++];
      await fn(item);
    }
  });
  await Promise.all(workers);
}

const serverSigner = () => umiSigner(serverSignerKeypair());

// ── CHECKING ──
async function stepCheck(c) {
  const [row] = await query('SELECT zip_path FROM collections WHERE id = ?', [c.id]);
  const result = await inspectCollectionZip(row.zip_path);
  await query('DELETE FROM collection_items WHERE collection_id = ?', [c.id]);
  if (!result.ok) {
    await setStatus(c.id, { status: 'INVALID', status_message: result.errors.join('\n').slice(0, 500), supply: 0 });
    return;
  }
  const items = result.items;
  for (let i = 0; i < items.length; i += 200) {
    const chunk = items.slice(i, i + 200);
    await query(
      `INSERT INTO collection_items (collection_id, idx, name, image_entry, image_mime, image_size, meta_entry, meta_size, attributes)
       VALUES ${chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
      chunk.flatMap((it) => [c.id, it.idx, it.name, it.imageEntry, it.imageMime, it.imageSize, it.metaEntry, it.metaSize, JSON.stringify(it.attributes)])
    );
  }
  const nameLength = Math.max(...items.map((it) => Buffer.byteLength(it.name, 'utf8')));
  const zip = await openZip(row.zip_path);
  try {
    const stamp = Date.now();
    const cover = result.collectionImage;
    const imageUrl = await bunnyPut(`c/${c.id}/cover-${stamp}.${ext(cover.entry)}`, await zip.read(cover.entry), cover.mime);
    const fields = {
      status: 'READY',
      status_message: null,
      supply: result.supply,
      name_length: nameLength,
      cover_entry: cover.entry,
      cover_mime: cover.mime,
      cover_size: cover.size,
      image_url: imageUrl,
      progress: 0,
      progress_total: 0,
      banner_entry: result.banner?.entry ?? null,
      hidden_entry: (result.hidden ?? cover).entry,
      hidden_mime: (result.hidden ?? cover).mime,
      hidden_size: (result.hidden ?? cover).size,
      hidden_image_url: imageUrl,
    };
    if (result.banner) {
      fields.banner_url = await bunnyPut(`c/${c.id}/banner-${stamp}.${ext(result.banner.entry)}`, await zip.read(result.banner.entry), result.banner.mime);
    }
    if (result.hidden) {
      fields.hidden_image_url = await bunnyPut(`c/${c.id}/hidden-${stamp}.${ext(result.hidden.entry)}`, await zip.read(result.hidden.entry), result.hidden.mime);
    }
    await mapLimit(items.slice(0, PREVIEW_COUNT), PREVIEW_COUNT, async (it) => {
      const url = await bunnyPut(`c/${c.id}/i/${it.idx}.${ext(it.imageEntry)}`, await zip.read(it.imageEntry), it.imageMime);
      await query('UPDATE collection_items SET image_cdn = ? WHERE collection_id = ? AND idx = ?', [url, c.id, it.idx]);
    });
    await setStatus(c.id, fields);
  } finally {
    zip.close();
  }
}

// ── PAID -> UPLOADING ──
async function remainingSizes(c, quote) {
  const rows = await query('SELECT image_size, meta_size, image_id, meta_id FROM collection_items WHERE collection_id = ?', [c.id]);
  const sizes = [];
  for (const r of rows) {
    if (!r.image_id) sizes.push(Number(r.image_size));
    if (!r.meta_id) sizes.push(Number(r.meta_size) + 600);
  }
  if (!quote.coverId) sizes.push(Number(c.cover_size), 2000);
  if (c.hidden && !quote.hiddenId) sizes.push(Number(c.hidden_size ?? c.cover_size), 2000);
  return sizes;
}

/*
 * Storage. The deployer keeps one Irys balance for every launch, so a top-up isn't the same as what a
 * collection used: the balance may already hold enough (left over from earlier launches), and a top-up
 * adds 10% headroom. So each collection is charged the storage price of its own files, once, and only
 * the network fee of a top-up counts on top. (Charging only the top-up made launches look nearly
 * free when the balance was already funded, and the storage money came back in the refund.)
 */
async function fund(c, quote) {
  const sizes = await remainingSizes(c, quote);
  if (!sizes.length) return;
  const cost = await quoteSizes(sizes);
  const { sent, txId } = await fundIrys((cost * 110n) / 100n, {
    pending: quote.irysFundPending ?? null,
    save: async (p) => {
      quote.irysFundPending = p;
      await saveQuote(c.id, quote);
    },
  });
  if (sent > 0n) {
    const delta = txId ? await deployerDelta(txId, -(sent + 10_000n)) : -(sent + 10_000n);
    await addSpent(c.id, delta + sent); // the transfer itself stays on the deployer's Irys balance
    await txLog({ kind: 'LAUNCH', refId: c.id, stage: 'storage-fund', ok: true, message: `Topped up storage with ${sent} lamports`, details: { txId, delta } });
  }
  if (!quote.storageCharged) {
    await addSpent(c.id, -cost);
    quote.storageCharged = cost.toString();
    await saveQuote(c.id, quote);
    await txLog({ kind: 'LAUNCH', refId: c.id, stage: 'storage-charge', ok: true, message: `Charged ${cost} lamports for storage`, details: { files: sizes.length } });
  }
}

async function saveQuote(id, quote) {
  await query('UPDATE collections SET quote = ? WHERE id = ?', [JSON.stringify(quote), id]);
}

async function stepPaid(c) {
  const quote = c.quote ?? {};
  quote.trackPaid = true;
  await fund(c, quote);
  quote.irysFunded = true;
  await saveQuote(c.id, quote);
  await setStatus(c.id, { status: 'UPLOADING', status_message: null, progress: 0, progress_total: c.supply * 2 + 2 });
}

function finalMetadata(c, item, original, imageUri) {
  const out = { ...(original && typeof original === 'object' ? original : {}) };
  out.name = item.name;
  out.symbol = c.symbol || out.symbol || '';
  out.description = typeof out.description === 'string' && out.description ? out.description : c.description ?? '';
  out.image = imageUri;
  if (c.website) out.external_url = c.website;
  out.attributes = typeof item.attributes === 'string' ? JSON.parse(item.attributes) : item.attributes ?? [];
  out.properties = { ...(typeof out.properties === 'object' ? out.properties : {}), files: [{ uri: imageUri, type: item.image_mime }], category: 'image' };
  delete out.seller_fee_basis_points;
  return out;
}

async function stepUpload(c) {
  const quote = c.quote ?? {};
  if (!quote.irysFunded) {
    await fund(c, quote);
    quote.irysFunded = true;
    await saveQuote(c.id, quote);
  }
  const [row] = await query('SELECT zip_path FROM collections WHERE id = ?', [c.id]);
  const gateway = arweaveGateway();
  const todo = await query(
    `SELECT * FROM collection_items WHERE collection_id = ? AND (image_id IS NULL OR meta_id IS NULL OR image_cdn IS NULL)
     ORDER BY idx LIMIT ${UPLOAD_BATCH}`,
    [c.id]
  );
  const zip = await openZip(row.zip_path);
  try {
    if (todo.length) {
      // Take as many items as fit in one round (by size), so big images don't fill memory.
      const batch = [];
      let bytes = 0;
      for (const item of todo) {
        if (batch.length && bytes + Number(item.image_size) > ROUND_BYTES) break;
        batch.push(item);
        bytes += Number(item.image_size);
      }
      const images = new Map();
      await mapLimit(batch, UPLOAD_CONCURRENCY, async (item) => {
        images.set(item.idx, await zip.read(item.image_entry));
      });
      const saveProgress = async () => {
        const [{ n }] = await query('SELECT COUNT(*) AS n FROM collection_items WHERE collection_id = ? AND image_id IS NOT NULL AND meta_id IS NOT NULL', [c.id]);
        await setStatus(c.id, { progress: Number(n) * 2, status_message: null, attempts: 0 });
      };

      // CDN copies (one request each, many at once) ...
      const cdnJob = mapLimit(
        batch.filter((it) => !it.image_cdn),
        UPLOAD_CONCURRENCY,
        async (item) => {
          const cdn = await bunnyPut(`c/${c.id}/i/${item.idx}.${ext(item.image_entry)}`, images.get(item.idx), item.image_mime);
          await query('UPDATE collection_items SET image_cdn = ? WHERE collection_id = ? AND idx = ?', [cdn, c.id, item.idx]);
        }
      );

      // ... while the permanent copies go up in bundles: each image and its metadata are signed
      // here first (so the metadata already knows the image link), then sent many per request.
      const storageJob = (async () => {
        const groups = [];
        for (const item of batch.filter((it) => !it.image_id || !it.meta_id)) {
          const txs = [];
          let imageId = item.image_id;
          if (!imageId) {
            const tx = await irysSign(images.get(item.idx), item.image_mime);
            txs.push(tx);
            imageId = tx.id;
          }
          let original = null;
          try {
            original = JSON.parse((await zip.read(item.meta_entry, 1_000_000)).toString('utf8'));
          } catch {
            original = null;
          }
          const metaTx = await irysSign(Buffer.from(JSON.stringify(finalMetadata(c, item, original, gateway + imageId))), 'application/json');
          txs.push(metaTx);
          groups.push({ item, txs, imageId, metaId: metaTx.id, size: txs.reduce((a, t) => a + t.size, 0) });
        }
        const bundles = [];
        let cur = null;
        for (const g of groups) {
          if (!cur || cur.size + g.size > BUNDLE_BYTES || cur.groups.length >= BUNDLE_ITEMS) {
            cur = { size: 0, groups: [] };
            bundles.push(cur);
          }
          cur.groups.push(g);
          cur.size += g.size;
        }
        await mapLimit(bundles, BUNDLE_CONCURRENCY, async (b) => {
          await irysUploadSigned(b.groups.flatMap((g) => g.txs));
          for (const g of b.groups) {
            await query('UPDATE collection_items SET image_id = ?, meta_id = ? WHERE collection_id = ? AND idx = ?', [g.imageId, g.metaId, c.id, g.item.idx]);
          }
          await saveProgress();
        });
      })();

      await Promise.all([cdnJob, storageJob]);
      await saveProgress();
      return;
    }
    // Collection image + collection metadata.
    if (!quote.coverId) {
      quote.coverId = await irysUpload(await zip.read(c.cover_entry), c.cover_mime);
      await saveQuote(c.id, quote);
    }
    if (!c.collection_uri) {
      const coverUri = gateway + quote.coverId;
      const json = {
        name: c.name,
        symbol: c.symbol || '',
        description: c.description ?? '',
        image: coverUri,
        ...(c.website ? { external_url: c.website } : {}),
        properties: { files: [{ uri: coverUri, type: c.cover_mime }], category: 'image' },
      };
      const id = await irysUpload(Buffer.from(JSON.stringify(json)), 'application/json');
      await setStatus(c.id, { collection_uri: gateway + id });
    }
    // Hidden mint: the placeholder every NFT shows until the reveal.
    if (c.hidden && !c.hidden_uri) {
      if (!quote.hiddenId) {
        quote.hiddenId = c.hidden_entry === c.cover_entry ? quote.coverId : await irysUpload(await zip.read(c.hidden_entry), c.hidden_mime);
        await saveQuote(c.id, quote);
      }
      const art = gateway + quote.hiddenId;
      const json = {
        name: c.name,
        symbol: c.symbol || '',
        description: c.description ?? '',
        image: art,
        properties: { files: [{ uri: art, type: c.hidden_mime }], category: 'image' },
        attributes: [{ trait_type: 'Status', value: 'Unrevealed' }],
      };
      const id = await irysUpload(Buffer.from(JSON.stringify(json)), 'application/json');
      await setStatus(c.id, { hidden_uri: gateway + id });
    }
    await setStatus(c.id, { status: 'DEPLOYING', status_message: null, progress: 0, progress_total: c.hidden ? 2 : c.supply, attempts: 0 });
  } catch (e) {
    if (/not enough balance|insufficient|402/i.test(String(e.message))) {
      quote.irysFunded = false;
      await saveQuote(c.id, quote);
    }
    throw e;
  } finally {
    zip.close();
  }
}

// ── DEPLOYING ──
/** Accounts every paid mint touches: the token, its program, the treasury's and payout wallets' token accounts. */
async function paymentAddresses(payouts) {
  const meta = await getTokenMeta();
  const mint = new PublicKey(meta.mint);
  const program = tokenProgramId(meta.tokenProgram);
  const ata = (owner) => getAssociatedTokenAddressSync(mint, new PublicKey(owner), true, program).toBase58();
  const pool = poolKeypair().publicKey.toBase58();
  const escrow = escrowKeypair().publicKey.toBase58();
  return [meta.mint, program.toBase58(), ata(treasuryPublicKey().toBase58()), pool, ata(pool), ata(escrow), ...payouts.map((p) => ata(p.wallet))];
}

async function goLive(c) {
  const [z] = await query('SELECT zip_path FROM collections WHERE id = ?', [c.id]);
  await setStatus(c.id, { status: 'LIVE', status_message: null, live_at: new Date(), zip_path: null, progress: c.hidden ? 2 : c.supply, attempts: 0 });
  await removeUpload(z.zip_path);
  await txLog({ kind: 'LAUNCH', refId: c.id, stage: 'live', ok: true, message: `${c.name} is live`, details: { candyMachine: c.candy_machine } });
}

async function stepDeploy(c) {
  const umi = getUmi();
  const quote = c.quote ?? {};

  const std = c.standard ?? 'core';
  if (!(await exists(c.collection_address))) {
    const payouts = await getPayouts(c);
    let address;
    let res;
    if (std === 'legacy') {
      const { mint, builder } = legacy.createCollectionNft(c, c.collection_uri, payouts);
      address = mint.publicKey.toString();
      await setStatus(c.id, { collection_address: address });
      res = await sendDeployerTx(builder, 400_000, getLegacyUmi());
    } else {
      const collection = generateSigner(umi);
      address = collection.publicKey.toString();
      await setStatus(c.id, { collection_address: address });
      const plugins = [
        {
          type: 'Royalties',
          basisPoints: c.royalty_bps,
          creators: payouts.map((p) => ({ address: publicKey(p.wallet), percentage: p.pct })),
          ruleSet: ruleSet('None'),
        },
      ];
      if (std === 'compressed') plugins.push({ type: 'BubblegumV2' });
      res = await sendDeployerTx(createCollection(umi, { collection, name: c.name, uri: c.collection_uri, plugins }), 400_000);
    }
    await addSpent(c.id, res.delta);
    await markPaid(c, quote, 'collection');
    await setStatus(c.id, { progress: 1 });
    await txLog({ kind: 'LAUNCH', refId: c.id, stage: 'collection', ok: true, message: `Collection ${address}`, details: { signature: res.signature, delta: res.delta, standard: std } });
    return;
  }

  await chargeIfMissed(c, quote, 'collection', [c.collection_address], std === 'legacy' ? quote.collectionRentLamports : null);

  // Compressed: one merkle tree sized for the supply, then live (no Candy Machine).
  if (std === 'compressed') {
    if (!(await exists(c.merkle_tree))) {
      const { merkleTree, builder } = await compressed.treeBuilder(quote.tree);
      await setStatus(c.id, { merkle_tree: merkleTree.publicKey.toString(), tree_depth: quote.tree.depth });
      const { delta, signature } = await sendDeployerTx(builder, 400_000);
      await addSpent(c.id, delta);
      await markPaid(c, quote, 'tree');
      await txLog({ kind: 'LAUNCH', refId: c.id, stage: 'tree', ok: true, message: `Merkle tree ${merkleTree.publicKey}`, details: { signature, delta, tree: quote.tree } });
      return;
    }
    await chargeIfMissed(c, quote, 'tree', [c.merkle_tree]);
    if (!c.lookup_table) {
      const payouts = await getPayouts(c);
      const { builders, lut } = await compressed.lookupTable(c, await paymentAddresses(payouts), payouts);
      for (const b of builders) {
        const { delta } = await sendDeployerTx(b, 100_000);
        await addSpent(c.id, delta);
      }
      await setStatus(c.id, { lookup_table: lut });
      await sleep(1500); // a lookup table is usable one slot after its last change
      return;
    }
    return goLive(c);
  }

  // Core where buyers pick: no Candy Machine, live as soon as the collection exists.
  if (std === 'core' && serverPicks(c)) return goLive(c);

  if (!(await exists(c.candy_machine))) {
    let revealHash = c.reveal_hash;
    if (c.hidden && !c.reveal_seed) {
      const seed = randomBytes(32).toString('hex');
      revealHash = createHash('sha256').update(seed).digest('hex');
      await setStatus(c.id, { reveal_seed: seed, reveal_hash: revealHash });
    }
    const cmUmi = std === 'legacy' ? getLegacyUmi() : umi;
    const cm = generateSigner(cmUmi);
    const guard = std === 'legacy' ? legacy.guardPda(cm.publicKey) : findCandyGuardPda(umi, { base: cm.publicKey })[0];
    await setStatus(c.id, { candy_machine: cm.publicKey.toString(), candy_guard: guard.toString(), lines_loaded: 0, guard_version: 2 });
    const third = some({ signerKey: publicKey(serverSignerKeypair().publicKey.toBase58()) });
    const guards = { thirdPartySigner: third };
    const groups = [
      {
        // public mints: the mint window (no end date = open until sold out) and the overall per-wallet limit;
        // phase rules are checked by the server before it co-signs
        label: 'pub',
        guards: {
          startDate: some({ date: dateTime(new Date(c.start_at).toISOString()) }),
          endDate: c.end_at ? some({ date: dateTime(new Date(c.end_at).toISOString()) }) : none(),
          mintLimit: c.per_wallet_limit ? some({ id: 1, limit: c.per_wallet_limit }) : none(),
        },
      },
      // creator airdrops: server-minted, no dates or limits
      { label: 'drop', guards: { thirdPartySigner: third } },
    ];
    const hiddenHash = c.hidden ? Uint8Array.from(Buffer.from(revealHash, 'hex')) : null;
    const builder =
      std === 'legacy'
        ? await legacy.createMachine(c, {
            cm,
            hiddenName: hiddenName(c.name),
            hiddenUri: c.hidden_uri,
            revealHash: hiddenHash,
            nameLength: Number(c.name_length) || 32,
            uriLength: quote.uriLength || 44,
            gateway: arweaveGateway(),
            guards,
            groups,
            payouts: await getPayouts(c),
          })
        : await createCandyMachine(umi, {
            candyMachine: cm,
            collection: publicKey(c.collection_address),
            collectionUpdateAuthority: umi.identity,
            itemsAvailable: c.supply,
            isMutable: true,
            configLineSettings: c.hidden
              ? none()
              : some({ prefixName: '', nameLength: Number(c.name_length) || 32, prefixUri: arweaveGateway(), uriLength: quote.uriLength || 44, isSequential: false }),
            hiddenSettings: c.hidden ? some({ name: hiddenName(c.name), uri: c.hidden_uri, hash: hiddenHash }) : none(),
            guards,
            groups,
          });
    const { delta, signature } = await sendDeployerTx(builder, 400_000, cmUmi);
    await addSpent(c.id, delta);
    await markPaid(c, quote, 'machine');
    await txLog({ kind: 'LAUNCH', refId: c.id, stage: 'candy-machine', ok: true, message: `Candy Machine ${cm.publicKey}`, details: { signature, delta, standard: std } });
    if (c.hidden && std === 'core') await goLive({ ...c, candy_machine: cm.publicKey.toString() });
    return;
  }

  await chargeIfMissed(c, quote, 'machine', [c.candy_machine, c.candy_guard]);

  // Legacy: a lookup table so the mint transaction fits (Candy Machine accounts + our payment accounts).
  if (std === 'legacy' && !c.lookup_table) {
    const extra = [...(await paymentAddresses(await getPayouts(c))), serverSignerKeypair().publicKey.toBase58()];
    const { builders, lut } = await legacy.lookupTable(c, extra);
    for (const b of builders) {
      const { delta } = await sendDeployerTx(b, 100_000, getLegacyUmi());
      await addSpent(c.id, delta);
    }
    await setStatus(c.id, { lookup_table: lut });
    await txLog({ kind: 'LAUNCH', refId: c.id, stage: 'lookup-table', ok: true, message: `Lookup table ${lut}` });
    await sleep(1500); // a lookup table is usable one slot after its last change
    return;
  }
  if (c.hidden) return goLive(c);

  const [{ lines_loaded: loaded0 }] = await query('SELECT lines_loaded FROM collections WHERE id = ?', [c.id]);
  let loaded = Number(loaded0);
  const perTx = quote.linesPerTx || 8;
  // Config lines go out in parallel waves (each transaction writes its own index range, so order doesn't
  // matter and re-sending a range just rewrites the same lines). Progress only moves past ranges that
  // landed with no gap before them; anything after a failed range is sent again next tick.
  const rows = await query(
    `SELECT idx, name, meta_id FROM collection_items WHERE collection_id = ? AND idx >= ? ORDER BY idx LIMIT ${Number(perTx * LINE_TXS_PER_TICK)}`,
    [c.id, loaded]
  );
  if (rows.some((r) => !r.meta_id)) throw new Error('Some items are missing their metadata upload');
  const chunks = [];
  for (let i = 0; i < rows.length; i += perTx) chunks.push({ index: loaded + i, lines: rows.slice(i, i + perTx).map((r) => ({ name: r.name, uri: r.meta_id })) });
  const results = await Promise.allSettled(
    chunks.map((ch) =>
      std === 'legacy'
        ? sendDeployerTx(legacy.addLines(c, ch.index, ch.lines), 150_000, getLegacyUmi())
        : sendDeployerTx(addConfigLines(umi, { candyMachine: publicKey(c.candy_machine), index: ch.index, configLines: ch.lines }), 150_000)
    )
  );
  let failure = null;
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (r.status === 'fulfilled') {
      await addSpent(c.id, r.value.delta);
      if (!failure) loaded = chunks[i].index + chunks[i].lines.length;
    } else if (!failure) failure = r.reason;
  }
  await setStatus(c.id, { lines_loaded: loaded, progress: loaded, attempts: 0, status_message: null });
  if (failure) throw failure;
  if (loaded < c.supply) return;

  const cmAccount = std === 'legacy' ? await legacy.fetchMachine(c.candy_machine) : await fetchCandyMachine(umi, publicKey(c.candy_machine));
  if (Number(cmAccount.itemsLoaded) < c.supply) {
    await setStatus(c.id, { lines_loaded: Number(cmAccount.itemsLoaded) });
    throw new Error(`Only ${cmAccount.itemsLoaded} of ${c.supply} items are loaded, retrying`);
  }
  await goLive(c);
}

// ── LIVE -> ENDING ──
async function checkLive() {
  await query("UPDATE collections SET status = 'ENDING', ended_reason = 'sold_out', attempts = 0, retry_at = NULL WHERE status = 'LIVE' AND minted >= supply AND supply > 0");
  await query("UPDATE collections SET status = 'ENDING', ended_reason = 'ended', attempts = 0, retry_at = NULL WHERE status = 'LIVE' AND end_at <= UTC_TIMESTAMP()");
}

// ── reveal (hidden mints) ──
/** Deterministic shuffle of 0..n-1 from the secret seed (published as its sha256 at deploy). */
function revealOrder(seed, n) {
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const h = createHmac('sha256', Buffer.from(seed, 'hex')).update(String(i)).digest();
    const j = Number(h.readBigUInt64BE(0) % BigInt(i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

const orderCache = new Map();

async function unrevealedCount(id) {
  const [r] = await query("SELECT COUNT(*) AS n FROM mints WHERE collection_id = ? AND status = 'CONFIRMED' AND revealed = 0", [id]);
  return Number(r.n);
}

/** Gives the next batch of minted NFTs their real name + metadata. Returns true if it did work. */
async function revealBatch(c) {
  const todo = await query(
    `SELECT id, asset, item_idx FROM mints WHERE collection_id = ? AND status = 'CONFIRMED' AND revealed = 0
     ORDER BY confirmed_at, id LIMIT ${REVEAL_PER_TX * REVEAL_TXS_PER_TICK}`,
    [c.id]
  );
  if (!todo.length) return false;
  const [seedRow] = await query('SELECT reveal_seed FROM collections WHERE id = ?', [c.id]);
  if (!orderCache.has(c.id)) orderCache.set(c.id, revealOrder(seedRow.reveal_seed, c.supply));
  const order = orderCache.get(c.id);
  // Assign item numbers first (in mint order), so a retry never reshuffles.
  for (const m of todo) {
    if (m.item_idx != null) continue;
    const [{ n }] = await query('SELECT COUNT(*) AS n FROM mints WHERE collection_id = ? AND item_idx IS NOT NULL', [c.id]);
    m.item_idx = order[Number(n)];
    await query('UPDATE mints SET item_idx = ? WHERE id = ? AND item_idx IS NULL', [m.item_idx, m.id]);
  }
  const umi = getUmi();
  const gateway = arweaveGateway();
  for (let i = 0; i < todo.length; i += REVEAL_PER_TX) {
    const batch = todo.slice(i, i + REVEAL_PER_TX);
    const items = await query(
      `SELECT idx, name, meta_id FROM collection_items WHERE collection_id = ? AND idx IN (${batch.map(() => '?').join(', ')})`,
      [c.id, ...batch.map((m) => m.item_idx)]
    );
    const byIdx = new Map(items.map((it) => [it.idx, it]));
    let delta;
    if (c.standard === 'legacy') {
      const builder = await legacy.revealBuilder(batch.map((m) => ({ mint: m.asset, name: byIdx.get(m.item_idx).name, uri: gateway + byIdx.get(m.item_idx).meta_id })));
      ({ delta } = await sendDeployerTx(builder, 300_000, getLegacyUmi()));
    } else {
      let builder = null;
      for (const m of batch) {
        const it = byIdx.get(m.item_idx);
        const ix = updateV1(umi, { asset: publicKey(m.asset), collection: publicKey(c.collection_address), newName: some(it.name), newUri: some(gateway + it.meta_id), newUpdateAuthority: none() });
        builder = builder ? builder.add(ix) : ix;
      }
      ({ delta } = await sendDeployerTx(builder, 200_000));
    }
    await addSpent(c.id, delta);
    await query(`UPDATE mints SET revealed = 1 WHERE id IN (${batch.map(() => '?').join(', ')})`, batch.map((m) => m.id));
  }
  return true;
}

async function revealTick() {
  const [c] = await query(
    `SELECT * FROM collections WHERE hidden = 1 AND reveal_requested = 1 AND status IN ('LIVE', 'ENDING')
     AND collection_address IS NOT NULL AND (retry_at IS NULL OR retry_at <= UTC_TIMESTAMP())
     ORDER BY updated_at LIMIT 1`
  );
  if (!c) return false;
  try {
    const worked = await revealBatch(c);
    if (!worked && !c.revealed_at) {
      await setStatus(c.id, { revealed_at: new Date() });
      await txLog({ kind: 'LAUNCH', refId: c.id, stage: 'revealed', ok: true, message: `${c.name} revealed` });
    }
    return worked;
  } catch (e) {
    console.error('[launch] reveal', c.id, e.message);
    await txLog({ kind: 'LAUNCH', refId: c.id, stage: 'reveal', ok: false, message: e.message });
    await setStatus(c.id, { retry_at: new Date(Date.now() + 60_000) });
    return false;
  }
}

// ── ENDING ──
async function stepClose(c) {
  const umi = getUmi();
  const quote = c.quote ?? {};
  const isLegacy = c.standard === 'legacy';
  // Rent that came back from closing the Candy Machine and its guard (counted as it arrives).
  const cameBack = async (delta) => {
    quote.rentBack = (BigInt(quote.rentBack ?? 0) + BigInt(delta)).toString();
    await saveQuote(c.id, quote);
  };
  if (await exists(c.candy_machine)) {
    const { delta } = isLegacy
      ? await sendDeployerTx(legacy.deleteMachine(c), 100_000, getLegacyUmi())
      : await sendDeployerTx(deleteCandyMachine(umi, { candyMachine: publicKey(c.candy_machine) }), 100_000);
    await addSpent(c.id, delta);
    await cameBack(delta);
    return;
  }
  if (await exists(c.candy_guard)) {
    const { delta } = isLegacy
      ? await sendDeployerTx(legacy.deleteGuard(c), 100_000, getLegacyUmi())
      : await sendDeployerTx(deleteCandyGuard(umi, { candyGuard: publicKey(c.candy_guard) }), 100_000);
    await addSpent(c.id, delta);
    await cameBack(delta);
    return;
  }
  // A close that landed after we stopped waiting (a timeout) returned its rent uncounted: count it now,
  // so the creator gets it back in the refund.
  if (quote.trackPaid && c.candy_machine && !quote.paid?.rentBack) {
    const missing = BigInt(quote.rentLamports ?? 0) - BigInt(quote.rentBack ?? 0);
    if (missing > 1_000_000n) await addSpent(c.id, missing);
    await markPaid(c, quote, 'rentBack');
  }
  // Hidden mints are revealed before the collection is handed over (we need its authority to reveal).
  if (c.hidden) {
    if (!c.reveal_requested) await setStatus(c.id, { reveal_requested: 1 });
    if ((await unrevealedCount(c.id)) > 0) {
      await revealBatch({ ...c, reveal_requested: 1 });
      return;
    }
    if (!c.revealed_at) await setStatus(c.id, { revealed_at: new Date() });
  }
  if (isLegacy) {
    // Each legacy NFT has its own update authority: hand them to the creator, then the collection NFT.
    const [{ moved }] = await query('SELECT authority_moved AS moved FROM collections WHERE id = ?', [c.id]);
    const mints = await query(
      `SELECT asset FROM mints WHERE collection_id = ? AND status = 'CONFIRMED' ORDER BY confirmed_at, id LIMIT ${AUTHORITY_PER_TX * 6} OFFSET ${Number(moved)}`,
      [c.id]
    );
    if (mints.length) {
      for (let i = 0; i < mints.length; i += AUTHORITY_PER_TX) {
        const batch = mints.slice(i, i + AUTHORITY_PER_TX).map((m) => m.asset);
        const { delta } = await sendDeployerTx(legacy.moveAuthority(batch, c.creator_wallet), 200_000, getLegacyUmi());
        await addSpent(c.id, delta);
        await query('UPDATE collections SET authority_moved = authority_moved + ? WHERE id = ?', [batch.length, c.id]);
      }
      return;
    }
    if (!(await legacy.collectionMovedTo(c, c.creator_wallet))) {
      const { delta } = await sendDeployerTx(legacy.moveAuthority([c.collection_address], c.creator_wallet), 100_000, getLegacyUmi());
      await addSpent(c.id, delta);
      return;
    }
  } else if (await exists(c.collection_address)) {
    const col = await fetchCollection(umi, publicKey(c.collection_address));
    if (col.updateAuthority.toString() !== c.creator_wallet) {
      if (col.updateDelegate) {
        try {
          const { delta } = await sendDeployerTx(removeCollectionPlugin(umi, { collection: col.publicKey, plugin: { type: 'UpdateDelegate' } }), 100_000);
          await addSpent(c.id, delta);
        } catch (e) {
          console.warn('[launch] remove update delegate', c.id, e.message);
        }
      }
      const { delta } = await sendDeployerTx(updateCollection(umi, { collection: col.publicKey, newUpdateAuthority: publicKey(c.creator_wallet) }), 100_000);
      await addSpent(c.id, delta);
      return;
    }
  }
  // Refund whatever is left of the deposit (rent came back, buffer unused). Sent at most once: the
  // signature is saved before sending, and a retry checks it instead of paying again.
  const [row] = await query('SELECT deposit_lamports, spent_lamports, refund_signature, refund_pending FROM collections WHERE id = ?', [c.id]);
  if (!row.refund_signature) {
    const fee = await deployerTxFee(50_000);
    // Protected launch: keep the network fees of the escrow payouts still to come.
    const [{ stage }] = await query('SELECT escrow_stage AS stage FROM collections WHERE id = ?', [c.id]);
    const escrowReserve = c.escrow ? BigInt(stage === 'holding' ? 2 : stage === 'half' ? 1 : 0) * (await deployerTxFee(80_000)) : 0n;
    const pending = row.refund_pending ? JSON.parse(row.refund_pending) : null;
    const refund = pending?.lamports ? BigInt(pending.lamports) : BigInt(row.deposit_lamports ?? 0) - BigInt(row.spent_lamports ?? 0) - fee - escrowReserve;
    if (refund > 5_000n) {
      const signature = await sendRefundOnce({
        table: 'collections',
        id: c.id,
        pending,
        to: c.creator_wallet,
        lamports: refund,
      });
      const delta = await deployerDelta(signature, -(refund + fee));
      await addSpent(c.id, delta + refund); // only the network fee counts as spent
      await setStatus(c.id, { refund_lamports: refund.toString(), refund_signature: signature, refund_pending: null });
    } else {
      await setStatus(c.id, { refund_lamports: '0', refund_signature: 'none', refund_pending: null });
    }
  }
  await setStatus(c.id, { status: 'CLOSED', closed_at: new Date(), status_message: null, attempts: 0 });
  await txLog({ kind: 'LAUNCH', refId: c.id, stage: 'closed', ok: true, message: `${c.name} closed (${c.ended_reason})` });
}

/**
 * A SOL refund from the deployer, sent at most once. The signed transaction's signature and amount are
 * saved first (refund_pending); a retry after a crash or timeout checks that one instead of paying again.
 */
async function sendRefundOnce({ table, id, pending, to, lamports }) {
  const deployer = deployerKeypair();
  const save = (p) =>
    query(`UPDATE ${table} SET refund_pending = ? WHERE id = ?`, [p ? JSON.stringify({ ...p, lamports: lamports.toString() }) : null, id]);
  return payOnce({
    pending,
    save,
    signer: deployer.publicKey.toBase58(),
    build: () =>
      buildTransaction({
        payer: deployer.publicKey,
        instructions: [SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: new PublicKey(to), lamports })],
        computeUnits: 20_000,
        signers: [deployer],
      }),
  });
}

// ── airdrops ──
async function finishAirdrop(a, reason) {
  const [row] = await query('SELECT deposit_lamports, spent_lamports, refund_signature, refund_pending FROM airdrops WHERE id = ?', [a.id]);
  if (!row.refund_signature) {
    const fee = await deployerTxFee(50_000);
    const pending = row.refund_pending ? JSON.parse(row.refund_pending) : null;
    const refund = pending?.lamports ? BigInt(pending.lamports) : BigInt(row.deposit_lamports) - BigInt(row.spent_lamports) - fee;
    if (refund > 5_000n) {
      const signature = await sendRefundOnce({ table: 'airdrops', id: a.id, pending, to: a.wallet, lamports: refund });
      const delta = await deployerDelta(signature, -(refund + fee));
      await query('UPDATE airdrops SET spent_lamports = spent_lamports + ?, refund_lamports = ?, refund_signature = ?, refund_pending = NULL WHERE id = ?', [(-(delta + refund)).toString(), refund.toString(), signature, a.id]);
    } else {
      await query("UPDATE airdrops SET refund_lamports = 0, refund_signature = 'none' WHERE id = ?", [a.id]);
    }
  }
  await query("UPDATE airdrops SET status = 'DONE', error = ? WHERE id = ?", [reason ?? null, a.id]);
  await txLog({ kind: 'AIRDROP', refId: a.id, stage: 'done', ok: true, message: reason ?? `Airdrop finished (${a.sent}/${a.total})` });
}

async function airdropTick() {
  const [a] = await query("SELECT * FROM airdrops WHERE status = 'PAID' AND (retry_at IS NULL OR retry_at <= UTC_TIMESTAMP()) ORDER BY updated_at LIMIT 1");
  if (!a) return false;
  const [c] = await query('SELECT * FROM collections WHERE id = ?', [a.collection_id]);
  try {
    const std = c.standard ?? 'core';
    const direct = serverPicks(c);
    if (c.status !== 'LIVE' || !(await exists(std === 'compressed' ? c.merkle_tree : direct ? c.collection_address : c.candy_machine))) {
      await finishAirdrop(a, 'The mint closed before every NFT was sent; the rest of your SOL was refunded.');
      return true;
    }
    const items = await query(`SELECT * FROM airdrop_items WHERE airdrop_id = ? AND signature IS NULL ORDER BY idx LIMIT ${AIRDROPS_PER_TICK}`, [a.id]);
    if (!items.length) {
      await finishAirdrop(a);
      return true;
    }
    const umi = getUmi();
    for (const it of items) {
      // A retry after an unconfirmed send: if the NFT exists, it went through.
      if (it.asset && (await exists(it.asset))) {
        await query("UPDATE airdrop_items SET signature = 'confirmed' WHERE airdrop_id = ? AND idx = ?", [a.id, it.idx]);
        continue;
      }
      // Room left? (Candy Machine count, or our own count for compressed)
      const [{ minted }] = await query('SELECT minted FROM collections WHERE id = ?', [c.id]);
      let full = Number(minted) >= c.supply;
      if (!full && !direct) {
        const cmAccount = std === 'legacy' ? await legacy.fetchMachine(c.candy_machine) : await fetchCandyMachine(umi, publicKey(c.candy_machine));
        full = Number(cmAccount.itemsRedeemed) >= Number(cmAccount.data.itemsAvailable);
      }
      if (full) {
        await finishAirdrop(a, 'The collection sold out before every NFT was sent; the rest of your SOL was refunded.');
        return true;
      }
      let assetId;
      let itemIdx = null;
      let signature;
      let delta;
      if (std === 'compressed') {
        const item = await pickItem(c.id);
        if (!item) {
          await finishAirdrop(a, 'The collection sold out before every NFT was sent; the rest of your SOL was refunded.');
          return true;
        }
        itemIdx = item.idx;
        ({ signature, delta } = await sendDeployerTx(
          compressed.mintBuilder(c, { owner: it.wallet, payer: umi.identity, name: item.name, uri: item.uri, payouts: await getPayouts(c) }),
          300_000
        ));
        assetId = await compressed.assetIdFromMint(signature).catch(() => null);
        await query('UPDATE airdrop_items SET asset = ? WHERE airdrop_id = ? AND idx = ?', [assetId, a.id, it.idx]);
      } else if (direct) {
        // Core, buyers pick: airdrops get a random free item.
        const item = await pickItem(c.id);
        if (!item) {
          await finishAirdrop(a, 'The collection sold out before every NFT was sent; the rest of your SOL was refunded.');
          return true;
        }
        itemIdx = item.idx;
        const asset = generateSigner(umi);
        assetId = asset.publicKey.toString();
        await query('UPDATE airdrop_items SET asset = ? WHERE airdrop_id = ? AND idx = ?', [assetId, a.id, it.idx]);
        ({ signature, delta } = await sendDeployerTx(coreDirect.directMint(c, { asset, owner: it.wallet, payer: umi.identity, name: item.name, uri: item.uri }), 250_000));
      } else if (std === 'legacy') {
        const { nftMint, builder } = await legacy.airdropMint(c, it.wallet, serverSignerKeypair());
        assetId = nftMint.publicKey.toString();
        await query('UPDATE airdrop_items SET asset = ? WHERE airdrop_id = ? AND idx = ?', [assetId, a.id, it.idx]);
        ({ signature, delta } = await sendDeployerTx(builder, 400_000, getLegacyUmi()));
      } else {
        const asset = generateSigner(umi);
        assetId = asset.publicKey.toString();
        await query('UPDATE airdrop_items SET asset = ? WHERE airdrop_id = ? AND idx = ?', [assetId, a.id, it.idx]);
        ({ signature, delta } = await sendDeployerTx(
          mintV1(umi, {
            candyMachine: publicKey(c.candy_machine),
            candyGuard: publicKey(c.candy_guard),
            collection: publicKey(c.collection_address),
            asset,
            owner: publicKey(it.wallet),
            group: some('drop'),
            mintArgs: { thirdPartySigner: some({ signer: serverSigner() }) },
          }),
          300_000
        ));
      }
      await query('UPDATE airdrops SET spent_lamports = spent_lamports + ?, sent = sent + 1, attempts = 0 WHERE id = ?', [(-delta).toString(), a.id]);
      await query('UPDATE airdrop_items SET signature = ? WHERE airdrop_id = ? AND idx = ?', [signature, a.id, it.idx]);
      await query(
        `INSERT INTO mints (id, collection_id, user_id, wallet, status, asset, usd_cents, price_raw, fee_bps, fee_raw, fee_treasury_raw, fee_burn_raw,
           holder, message_hash, signature, confirmed_at, kind, item_idx)
         VALUES (UUID(), ?, ?, ?, 'CONFIRMED', ?, 0, 0, 0, 0, 0, 0, 0, '', ?, NOW(), 'airdrop', ?)`,
        [c.id, a.user_id, it.wallet, assetId ?? signature, signature, itemIdx]
      );
      await query('UPDATE collections SET minted = minted + 1 WHERE id = ?', [c.id]);
    }
    return true;
  } catch (e) {
    const attempts = Number(a.attempts) + 1;
    console.error('[airdrop]', a.id, e.message);
    await txLog({ kind: 'AIRDROP', refId: a.id, stage: 'mint', ok: false, message: e.message });
    if (attempts >= 8) await finishAirdrop(a, 'Some NFTs could not be sent; the rest of your SOL was refunded.');
    else await query('UPDATE airdrops SET attempts = ?, retry_at = ? WHERE id = ?', [attempts, new Date(Date.now() + Math.min(30, 2 ** attempts) * 60_000), a.id]);
    return false;
  }
}

// ── housekeeping ──
async function cleanupStaleDrafts() {
  // Unpaid collections nobody has touched for 30 days, and cancellations that stopped half way.
  const rows = await query(
    `SELECT id FROM collections WHERE (status IN ('DRAFT', 'READY', 'INVALID') AND updated_at < UTC_TIMESTAMP() - INTERVAL ${ABANDONED_DAYS} DAY)
     OR (status = 'DELETING' AND updated_at < UTC_TIMESTAMP() - INTERVAL 10 MINUTE) LIMIT 20`
  );
  for (const r of rows) {
    if (await purgeUnpaid(r.id)) await txLog({ kind: 'LAUNCH', refId: r.id, stage: 'cleanup', ok: true, message: 'Deleted an unpaid collection left untouched' });
  }
}

// ── loop ──
const STEPS = { CHECKING: stepCheck, PAID: stepPaid, UPLOADING: stepUpload, DEPLOYING: stepDeploy, ENDING: stepClose };

async function nextJob() {
  const [c] = await query(
    `SELECT * FROM collections WHERE status IN ('CHECKING', 'ENDING', 'PAID', 'UPLOADING', 'DEPLOYING')
     AND (retry_at IS NULL OR retry_at <= UTC_TIMESTAMP())
     ORDER BY FIELD(status, 'CHECKING', 'ENDING', 'PAID', 'UPLOADING', 'DEPLOYING'), updated_at LIMIT 1`
  );
  if (!c) return null;
  if (typeof c.quote === 'string') c.quote = JSON.parse(c.quote);
  return c;
}

// Errors from a busy or flaky network, not from the launch itself.
const TRANSIENT = /429|too many requests|rate limit|timeout|timed out|block ?height exceeded|blockhash not found|expired|fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|50[234]|service unavailable|bad gateway/i;

async function runOne(c) {
  try {
    await STEPS[c.status](c);
  } catch (e) {
    const attempts = Number(c.attempts) + 1;
    // A busy RPC (rate limit, timeout, expired blockhash) clears in seconds: try again soon. Other errors
    // back off for minutes (2, 4, 8… up to 30).
    const transient = TRANSIENT.test(String(e?.message ?? ''));
    const waitMs = transient && attempts <= 6 ? Math.min(15_000 * attempts, 90_000) : Math.min(30, 2 ** Math.min(attempts, 5)) * 60_000;
    console.error(`[launch] ${c.id} ${c.status} failed (attempt ${attempts}):`, e.message);
    await txLog({ kind: 'LAUNCH', refId: c.id, stage: c.status.toLowerCase(), ok: false, message: e.message, details: { attempts, stack: String(e.stack).slice(0, 2000) } });
    if (c.status === 'CHECKING') {
      await setStatus(c.id, { status: 'INVALID', status_message: "We couldn't read this zip. Check it and upload again." });
      return;
    }
    await setStatus(c.id, {
      attempts,
      retry_at: new Date(Date.now() + waitMs),
      status_message: attempts >= (transient ? 5 : 3) ? 'Taking longer than usual. We keep retrying automatically.' : 'Retrying in a moment…',
    });
  }
}

let lastHousekeeping = 0;

/*
 * Every 20 seconds: transactions the site prepared (and the server co-signed) that never came back
 * through the site. They could still have been sent another way, so each is looked up on chain and
 * booked, or dropped (freeing whatever it held) once it can no longer land.
 */
let lastSettle = 0;
async function settleStale() {
  if (Date.now() - lastSettle < 20_000) return;
  lastSettle = Date.now();
  const jobs = [
    ['mints', settleStaleMints],
    ['pool', settleStalePoolTrades],
    ['market', settleStaleTrades],
    ['launch payments', settleStaleLaunchPayments],
    ['airdrop payments', settleStaleAirdropPayments],
    ['api plan payments', settleStalePlanPayments],
    ['api usage', () => flushUsage(true)],
  ];
  for (const [name, fn] of jobs) await fn().catch((e) => console.error(`[settle] ${name}`, e.message));
}

export async function workerTick() {
  await settleStale();
  if (Date.now() - lastHousekeeping > 60_000) {
    lastHousekeeping = Date.now();
    await checkLive().catch((e) => console.error('[launch] checkLive', e.message));
    await cleanupStaleDrafts().catch((e) => console.error('[launch] cleanup', e.message));
  }
  let busy = false;
  const c = await nextJob();
  if (c) {
    await runOne(c);
    busy = true;
  }
  if (await airdropTick().catch((e) => console.error('[airdrop] tick', e.message))) busy = true;
  if (await revealTick().catch((e) => console.error('[reveal] tick', e.message))) busy = true;
  if (await escrowTick().catch((e) => console.error('[escrow] tick', e.message))) busy = true;
  if (await expireOffersTick().catch((e) => console.error('[market] tick', e.message))) busy = true;
  if (await auctionsTick().catch((e) => console.error('[auctions] tick', e.message))) busy = true;
  await snapshotTick().catch((e) => console.error('[market] snapshot', e.message));
  return busy;
}

/** Starts the job loop once per server process. */
export function startLaunchWorker() {
  if (globalThis.__cbLaunchWorker) return;
  globalThis.__cbLaunchWorker = true;
  (async () => {
    await sleep(5000);
    for (;;) {
      let busy = false;
      try {
        busy = await workerTick();
      } catch (e) {
        console.error('[launch] tick', e.message);
      }
      await sleep(busy ? 300 : 4000);
    }
  })();
  console.log('[launch] worker started');
}
