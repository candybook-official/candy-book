import { query } from './db';

/*
 * Notifications: the bell in the header. Written when something happens to you that you'd otherwise only
 * find by checking: your listing sold, someone offered on your NFT, your offer was accepted, you won a
 * raffle, your mint went through. News of the same kind about the same thing (25 of your NFTs selling in
 * one sweep, a 100-NFT mint) is folded into one notification while it's unread, with a count.
 *
 * Writing one must never break what triggered it: every hook calls notify(...).catch(() => {}).
 */

const FOLD_HOURS = 12; // an unread notification this recent absorbs more of the same
const KEEP = 200; // per user; older ones are dropped
const usd = (cents) => `$${(Number(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * n: { kind, group?, title: string | (count) => string, body?: string | (count) => string, url?, image? }.
 * With `group`, an unread notification of the same group from the last few hours is updated instead.
 */
export async function notify(userId, n) {
  if (!userId) return;
  const text = (v, count) => (typeof v === 'function' ? v(count) : v ?? null);
  const clip = (v, max) => (v == null ? null : String(v).slice(0, max));
  if (n.group) {
    const [row] = await query(
      `SELECT id, count FROM notifications WHERE user_id = ? AND group_key = ? AND read_at IS NULL AND updated_at > UTC_TIMESTAMP() - INTERVAL ${FOLD_HOURS} HOUR
       ORDER BY id DESC LIMIT 1`,
      [userId, n.group]
    );
    if (row) {
      const count = Number(row.count) + 1;
      await query('UPDATE notifications SET count = ?, title = ?, body = ?, url = COALESCE(?, url), image = COALESCE(?, image) WHERE id = ?', [
        count,
        clip(text(n.title, count), 200),
        clip(text(n.body, count), 400),
        clip(text(n.url, count), 300),
        clip(n.image, 600),
        row.id,
      ]);
      return;
    }
  }
  await query('INSERT INTO notifications (user_id, kind, group_key, title, body, url, image) VALUES (?, ?, ?, ?, ?, ?, ?)', [
    userId,
    String(n.kind).slice(0, 24),
    n.group ? String(n.group).slice(0, 120) : null,
    clip(text(n.title, 1), 200),
    clip(text(n.body, 1), 400),
    clip(text(n.url, 1), 300),
    clip(n.image, 600),
  ]);
  // By email too, when the user turned that kind on (folded repeats above aren't emailed again).
  import('./email')
    .then((m) => m.emailNotification(userId, { kind: n.kind, title: text(n.title, 1), body: text(n.body, 1), url: text(n.url, 1) }))
    .catch(() => undefined);
}

/** The user behind a wallet (null if that wallet never signed in to Candybook). */
async function userOfWallet(wallet) {
  if (!wallet) return null;
  const [u] = await query('SELECT id FROM users WHERE wallet_address = ? LIMIT 1', [wallet]);
  return u?.id ?? null;
}

/** A name and picture for an NFT, from what Candybook already knows (listings, then the NFT index). */
async function nftInfo(asset) {
  if (!asset) return { name: 'an NFT', image: null };
  const [l] = await query('SELECT name, image FROM market_listings WHERE asset = ? ORDER BY created_at DESC LIMIT 1', [asset]);
  if (l?.name) return { name: l.name, image: l.image };
  const { nftByAddress } = await import('./nfts');
  const n = await nftByAddress(asset).catch(() => null);
  return { name: n?.name || 'an NFT', image: n?.image ?? null, owner: n?.owner ?? null };
}

async function collectionInfo(id) {
  const [c] = await query('SELECT id, slug, name, image_url FROM collections WHERE id = ?', [id]);
  return c ?? null;
}

// ── the events ──

/** A marketplace trade was booked (market.confirmTrade). */
export async function onTrade(t) {
  if (t.kind === 'buy' && t.listing_id) {
    const [l] = await query('SELECT seller_user_id, seller_wallet, name, image, usd_cents, collection_id FROM market_listings WHERE id = ?', [t.listing_id]);
    if (!l) return;
    const c = await collectionInfo(l.collection_id);
    await notify(l.seller_user_id ?? (await userOfWallet(l.seller_wallet)), {
      kind: 'sold',
      group: `sold:${l.collection_id}`,
      title: (n) => (n === 1 ? `${l.name || 'Your NFT'} sold for ${usd(l.usd_cents)}` : `${n} of your NFTs sold${c ? ` in ${c.name}` : ''}`),
      body: (n) => (n === 1 ? `Your listing in ${c?.name ?? 'the marketplace'} was bought. The payment is in your wallet.` : `Latest: ${l.name || 'an NFT'} for ${usd(l.usd_cents)}. The payments are in your wallet.`),
      url: (n) => (n === 1 ? `/nft/${t.asset}` : c ? `/c/${c.slug}` : '/wallet'),
      image: l.image,
    });
    return;
  }
  if (t.kind === 'offer' && t.offer_id) {
    const [o] = await query('SELECT asset, collection_id, usd_cents, wallet FROM market_offers WHERE id = ?', [t.offer_id]);
    if (!o?.asset) return; // collection offers go to every holder: no notification for those
    const [listed] = await query("SELECT seller_wallet FROM market_listings WHERE asset = ? AND status = 'ACTIVE' LIMIT 1", [o.asset]);
    const info = await nftInfo(o.asset);
    let owner = listed?.seller_wallet ?? info.owner ?? null;
    if (!owner) {
      const { nftByAddress } = await import('./nfts');
      owner = (await nftByAddress(o.asset).catch(() => null))?.owner ?? null;
    }
    if (!owner || owner === o.wallet) return;
    await notify(await userOfWallet(owner), {
      kind: 'offer',
      group: `offer:${o.asset}`,
      title: (n) => (n === 1 ? `New offer on ${info.name}: ${usd(o.usd_cents)}` : `${n} new offers on ${info.name}`),
      body: (n) => (n === 1 ? 'Accept it from the NFT page, or let it run out.' : `Latest: ${usd(o.usd_cents)}. See them on the NFT page.`),
      url: `/nft/${o.asset}`,
      image: info.image,
    });
    return;
  }
  if (t.kind === 'accept' && t.offer_id) {
    const [o] = await query('SELECT user_id, wallet, usd_cents, collection_id, asset FROM market_offers WHERE id = ?', [t.offer_id]);
    if (!o) return;
    const info = await nftInfo(t.asset);
    const c = await collectionInfo(o.collection_id);
    await notify(o.user_id ?? (await userOfWallet(o.wallet)), {
      kind: 'accepted',
      group: `accepted:${t.offer_id}`,
      title: (n) => (n === 1 ? `Your offer was accepted: ${info.name}` : `${n} NFTs bought with your offer on ${c?.name ?? 'a collection'}`),
      body: (n) => (n === 1 ? `You bought it for ${usd(o.usd_cents)}. It's in your wallet.` : `Latest: ${info.name}. They're in your wallet.`),
      url: (n) => (n === 1 ? `/nft/${t.asset}` : c ? `/c/${c.slug}` : '/wallet'),
      image: info.image,
    });
  }
}

/** A mint was booked (mint.confirmMint). One notification per collection while unread. */
export async function onMint(m) {
  const c = await collectionInfo(m.collection_id);
  if (!c) return;
  await notify(m.user_id, {
    kind: 'minted',
    group: `minted:${m.collection_id}`,
    title: (n) => (n === 1 ? `Your mint from ${c.name} went through` : `You minted ${n} from ${c.name}`),
    body: (n) => (n === 1 ? "It's in your wallet." : "They're in your wallet."),
    url: (n) => (n === 1 && m.asset ? `/nft/${m.asset}` : `/c/${c.slug}`),
    image: c.image_url,
  });
}

/** Raffle winners were drawn (raffles.drawOne): winners [{ wallet, user_id? }]. */
export async function onRaffleWon(r, winners) {
  for (const w of winners) {
    await notify(w.user_id ?? (await userOfWallet(w.wallet)), {
      kind: 'won',
      group: `won:${r.id}`,
      title: `You won a raffle: ${r.prize_name || 'the prize'}`,
      body: "Your prize is being sent to your wallet automatically.",
      url: `/raffles/${r.id}`,
      image: r.prize_image ?? null,
    });
  }
}

// ── reading ──

/** The newest notifications and how many are unread: { unread, items }. */
export async function listNotifications(user, { limit = 30 } = {}) {
  const lim = Math.min(50, Math.max(1, Number(limit) || 30));
  const [[{ n }], rows] = await Promise.all([
    query('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', [user.id]),
    query(`SELECT id, kind, count, title, body, url, image, read_at, updated_at FROM notifications WHERE user_id = ? ORDER BY updated_at DESC, id DESC LIMIT ${lim}`, [user.id]),
  ]);
  return {
    unread: Number(n),
    items: rows.map((r) => ({ id: Number(r.id), kind: r.kind, count: Number(r.count), title: r.title, body: r.body, url: r.url, image: r.image, read: Boolean(r.read_at), at: r.updated_at })),
  };
}

/** Marks some (ids) or all of the user's notifications read, and trims old ones. */
export async function markRead(user, ids = null) {
  if (Array.isArray(ids)) {
    const list = ids.map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, 100);
    if (list.length) await query(`UPDATE notifications SET read_at = UTC_TIMESTAMP() WHERE user_id = ? AND read_at IS NULL AND id IN (${list.map(() => '?').join(', ')})`, [user.id, ...list]);
  } else {
    await query('UPDATE notifications SET read_at = UTC_TIMESTAMP() WHERE user_id = ? AND read_at IS NULL', [user.id]);
  }
  // Keep the newest KEEP per user.
  const [cut] = await query(`SELECT id FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 1 OFFSET ${KEEP}`, [user.id]);
  if (cut) await query('DELETE FROM notifications WHERE user_id = ? AND id <= ?', [user.id, cut.id]);
  return listNotifications(user);
}
