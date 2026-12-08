import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { query } from './db';
import { rawAsset, sampleOfCollection } from './das';
import { ensureExternal } from './external';
import { ExternalError } from './standards/external';
import { isAddress } from './collection-rules.mjs';
import { isWalletAddress } from './solana';
import { publicView } from './collections';
import { txLog } from './tx-log';

/*
 * Listed projects: outside Solana NFT collections on Candybook.
 *
 *  - Anyone can add one by its collection address. It gets a page (/c/<slug>), shows on the marketplace when
 *    NFTs are listed, and appears under Collections → Listed projects. No ownership needed to add it.
 *  - The team behind it claims it by signing a message with the collection's update authority or one of
 *    its verified creator wallets. A claimed project is edited from the Dashboard (description, website, X,
 *    links, cover, banner) and can earn the verified badge like a Candybook launch.
 */

export class ProjectError extends Error {}

const CLAIM_MINUTES = 10;

/** Who can claim a collection: { authorities: [wallet], creators: [wallet] } from the chain. */
async function claimants(address, sample) {
  const authorities = new Set();
  const creators = new Set();
  const col = await rawAsset(address).catch(() => null);
  for (const a of col?.authorities ?? []) if (a.address && (a.scopes ?? []).some((s) => s === 'full' || s === 'metadata')) authorities.add(a.address);
  for (const c of col?.creators ?? []) if (c.verified && c.address) creators.add(c.address);
  for (const nft of sample ?? []) {
    for (const c of nft.creators ?? []) if (c.verified && c.address) creators.add(c.address);
    for (const a of nft.authorities ?? []) if (a.address && (a.scopes ?? []).includes('full')) authorities.add(a.address);
  }
  authorities.delete(address); // Core assets name their collection as authority
  return { authorities: [...authorities], creators: [...creators].filter((w) => !authorities.has(w)) };
}

function projectView(c, extra = {}) {
  const v = publicView(c, []);
  return {
    id: v.id,
    slug: v.slug,
    name: v.name,
    image: v.image,
    banner: v.banner,
    description: v.description,
    collectionAddress: v.collectionAddress,
    verified: v.verified,
    claimed: v.claimed,
    owner: c.creator_wallet || null,
    ...extra,
  };
}

/**
 * Adds an outside collection by its address (or finds the existing page). Returns the project with who can
 * claim it. Candybook launches answer with their own page.
 */
export async function addProject(user, address) {
  const a = String(address ?? '').trim();
  if (!isAddress(a)) throw new ProjectError('Enter the collection address (the on-chain collection, not a single NFT)');
  const [mine] = await query("SELECT * FROM collections WHERE collection_address = ? ORDER BY external ASC LIMIT 1", [a]);
  if (mine && !Number(mine.external)) {
    if (['LIVE', 'ENDING', 'CLOSED'].includes(mine.status)) return { launched: true, project: projectView(mine) };
    throw new ProjectError('This collection is launching on Candybook. It gets its page when it goes live.');
  }
  let sample;
  try {
    sample = await sampleOfCollection(a, 5);
  } catch {
    throw new ProjectError("Couldn't reach the NFT index. Try again in a moment.");
  }
  if (!sample.length) {
    // Maybe they pasted one NFT's address: point them to its collection.
    const nft = await rawAsset(a).catch(() => null);
    const g = nft?.grouping?.find((x) => x.group_key === 'collection')?.group_value;
    if (g && g !== a) throw new ProjectError(`That's a single NFT. Its collection address is ${g}.`);
    throw new ProjectError('No NFTs found in that collection. Check the address: it must be a verified Solana NFT collection.');
  }
  let row = mine ?? null;
  let lastError = null;
  for (const nft of sample) {
    if (row) break;
    try {
      row = await ensureExternal(nft);
    } catch (e) {
      lastError = e;
    }
  }
  if (!row) throw new ProjectError(lastError instanceof ExternalError ? lastError.message : "Couldn't add this collection. Try again in a moment.");
  if (row.suspended) throw new ProjectError('This collection has been paused on Candybook.');
  if (user) await query('UPDATE collections SET added_by = COALESCE(added_by, ?) WHERE id = ?', [user.id, row.id]);
  const who = await claimants(row.collection_address, sample);
  const [fresh] = await query('SELECT * FROM collections WHERE id = ?', [row.id]);
  return { launched: false, project: projectView(fresh, { canClaim: who }) };
}

/** The message a claimer signs (nothing is sent on chain, nothing is paid). */
export function claimMessage(c, wallet, issued) {
  return [
    'Candybook: claim a listed project',
    `Collection: ${c.name}`,
    `Address: ${c.collection_address}`,
    `Wallet: ${wallet}`,
    `Issued: ${issued}`,
    'Signing proves you control this wallet. It costs nothing.',
  ].join('\n');
}

export async function claimInfo(user, slug) {
  const [c] = await query("SELECT * FROM collections WHERE slug = ? AND status = 'EXTERNAL'", [String(slug ?? '').slice(0, 80)]);
  if (!c) throw new ProjectError('Project not found');
  const sample = await sampleOfCollection(c.collection_address, 5).catch(() => []);
  const who = await claimants(c.collection_address, sample);
  const wallet = user?.wallet_address ?? null;
  const issued = new Date().toISOString();
  return {
    project: projectView(c),
    canClaim: who,
    eligible: Boolean(wallet && (who.authorities.includes(wallet) || who.creators.includes(wallet))),
    youOwn: Boolean(user && Number(c.creator_user_id) === Number(user.id)),
    message: wallet ? claimMessage(c, wallet, issued) : null,
    issued,
  };
}

export async function claimProject(user, slug, { issued, signature }) {
  const wallet = user.wallet_address;
  if (!isWalletAddress(wallet)) throw new ProjectError('Sign in with a Solana wallet first');
  const [c] = await query("SELECT * FROM collections WHERE slug = ? AND status = 'EXTERNAL'", [String(slug ?? '').slice(0, 80)]);
  if (!c) throw new ProjectError('Project not found');
  if (c.suspended) throw new ProjectError('This collection has been paused on Candybook.');
  const at = Date.parse(String(issued ?? ''));
  if (!Number.isFinite(at) || Math.abs(Date.now() - at) > CLAIM_MINUTES * 60_000) throw new ProjectError('That signature expired. Try again.');
  const message = claimMessage(c, wallet, new Date(at).toISOString());
  let ok = false;
  try {
    ok = nacl.sign.detached.verify(new TextEncoder().encode(message), bs58.decode(String(signature ?? '')), bs58.decode(wallet));
  } catch {
    ok = false;
  }
  if (!ok) throw new ProjectError("That signature doesn't match. Try again.");
  const sample = await sampleOfCollection(c.collection_address, 5).catch(() => []);
  const who = await claimants(c.collection_address, sample);
  const proof = who.authorities.includes(wallet) ? 'authority' : who.creators.includes(wallet) ? 'creator' : null;
  if (!proof) throw new ProjectError("This wallet isn't the collection's update authority or a verified creator. Sign in with that wallet to claim.");
  await query('UPDATE collections SET creator_user_id = ?, creator_wallet = ?, claimed_at = UTC_TIMESTAMP() WHERE id = ?', [user.id, wallet, c.id]);
  await query('INSERT INTO project_claims (collection_id, user_id, wallet, proof, message, signature) VALUES (?, ?, ?, ?, ?, ?)', [c.id, user.id, wallet, proof, message.slice(0, 400), String(signature).slice(0, 120)]);
  await txLog({ userId: user.id, kind: 'PROJECT', refId: c.id, stage: 'claim', ok: true, message: `Claimed ${c.name} as ${proof}` });
  const [fresh] = await query('SELECT * FROM collections WHERE id = ?', [c.id]);
  return { project: projectView(fresh) };
}

/** Listed projects (outside collections on Candybook), 20 a page: claimed and verified first. */
export async function listProjects(page = 1, limit = 20, q = '') {
  const pg = Math.max(1, Number(page) || 1);
  const lim = Math.min(50, Math.max(1, Number(limit) || 20));
  const where = ["status = 'EXTERNAL'", 'suspended = 0'];
  const args = [];
  const s = String(q ?? '').trim().slice(0, 60);
  if (s) {
    where.push('(name LIKE ? OR collection_address = ?)');
    args.push(`%${s.replace(/[%_\\]/g, '\\$&')}%`, s);
  }
  const [rows, [{ n }]] = await Promise.all([
    query(`SELECT * FROM collections WHERE ${where.join(' AND ')} ORDER BY verified DESC, claimed_at IS NULL, created_at DESC LIMIT ${lim} OFFSET ${(pg - 1) * lim}`, args),
    query(`SELECT COUNT(*) AS n FROM collections WHERE ${where.join(' AND ')}`, args),
  ]);
  return { projects: rows.map((r) => projectView(r)), total: Number(n), page: pg, pages: Math.ceil(Number(n) / lim) };
}
