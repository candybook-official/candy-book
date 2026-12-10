import { route } from '../../../lib/api';
import { query } from '../../../lib/db';
import { isAddress, isDomainName } from '../../../lib/collection-rules.mjs';
import { resolveName } from '../../../lib/sns';
import { solscanAccountUrl } from '../../../lib/links.mjs';
import { searchProfiles, verifiedByWallet } from '../../../lib/profiles';

export const dynamic = 'force-dynamic';

// Launches, and third-party collections already on the marketplace.
const LAUNCHED = "status IN ('LIVE', 'ENDING', 'CLOSED', 'EXTERNAL') AND suspended = 0";

function state(c) {
  if (c.status === 'EXTERNAL') return ['market', 'Marketplace'];
  if (c.supply > 0 && c.minted >= c.supply) return ['sold-out', 'Sold out'];
  if (c.status === 'LIVE') return ['live', 'Live'];
  return ['ended', 'Ended'];
}

const view = (c) => {
  const [s, label] = state(c);
  return { slug: c.slug, name: c.name, image: c.image_url, minted: c.minted, supply: c.supply, state: s, stateLabel: label, verified: Boolean(c.verified) };
};

/** GET ?q= : launched collections and verified creators by name or @username, or where an address leads (collection, NFT, wallet). */
export const GET = route(
  async ({ request }) => {
    const q = String(new URL(request.url).searchParams.get('q') ?? '').trim().slice(0, 64);
    if (q.length < 2) return { collections: [], profiles: [], address: null };

    // A Solana name (devswitch.sol): the profile of the wallet it points to.
    if (isDomainName(q)) {
      const wallet = await resolveName(q).catch(() => null);
      if (!wallet) return { collections: [], profiles: [], address: null, nameMissing: true };
      const v = (await verifiedByWallet([wallet])).get(wallet);
      return {
        collections: [],
        profiles: [{ wallet, handle: v?.handle ?? null, name: v?.name || q.toLowerCase(), avatar: v?.avatar ?? null }],
        address: { label: `${q.toLowerCase()} on Solscan`, href: solscanAccountUrl(wallet), value: wallet },
      };
    }

    if (isAddress(q)) {
      const cols = 'slug, name, image_url, minted, supply, status, verified';
      const [col] = await query(`SELECT ${cols} FROM collections WHERE ${LAUNCHED} AND collection_address = ? LIMIT 1`, [q]);
      if (col) return { collections: [view(col)], profiles: [], address: null };
      const [created, verified] = await Promise.all([
        query(`SELECT ${cols} FROM collections WHERE ${LAUNCHED} AND creator_wallet = ? ORDER BY live_at DESC LIMIT 12`, [q]),
        verifiedByWallet([q]),
      ]);
      const v = verified.get(q);
      const profiles = v ? [{ wallet: q, handle: v.handle, name: v.name, avatar: v.avatar }] : [];
      if (created.length || v) return { collections: created.map(view), profiles, address: { label: 'This wallet on Solscan', href: solscanAccountUrl(q), value: q } };
      // Anything else: an NFT (any Candybook standard) opens on our NFT page.
      return { collections: [], profiles: [], address: { label: 'Open as an NFT', href: `/nft/${q}`, value: q } };
    }

    const like = `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
    const profiles = await searchProfiles(q).catch(() => []);
    if (q.startsWith('@')) return { collections: [], profiles, address: null };
    const rows = await query(
      `SELECT slug, name, image_url, minted, supply, status, verified FROM collections WHERE ${LAUNCHED} AND (name LIKE ? OR symbol LIKE ?)
       ORDER BY (name LIKE ?) DESC, FIELD(status, 'LIVE', 'ENDING', 'CLOSED', 'EXTERNAL'), live_at DESC LIMIT 12`,
      [like, like, `${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`]
    );
    return { collections: rows.map(view), profiles, address: null };
  },
  { auth: false, scope: 'search', max: 120 }
);
