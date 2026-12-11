import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import nacl from 'tweetnacl';
import { PublicKey } from '@solana/web3.js';
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, createBurnCheckedInstruction, getAssociatedTokenAddressSync, unpackMint } from '@solana/spl-token';
import { query } from './db';
import { getSettings } from './settings';
import { getPrices } from './price';
import { getTokenMeta } from './token-market';
import { splitFee } from './fee-math.mjs';
import { centsToRaw, formatTokens, parseTokenAmount } from './token-math.mjs';
import { treasuryPublicKey } from './keys';
import { ownerAssetsInCollection, rawAsset } from './das';
import { isAddress } from './collection-rules.mjs';
import { messageHash } from './tx-verify';
import { txLog } from './tx-log';
import { siteUrl } from './meta';
import {
  buildTransaction,
  explainTxError,
  findByReference,
  getConnection,
  getTokenRaw,
  isWalletAddress,
  sendSignedTransaction,
  simulateTransaction,
  tokenProgramId,
  transferIx,
} from './solana';

/*
 * The Candybook Discord bot: holder roles for any Discord server.
 *
 *  - It works through Discord's Interactions endpoint (POST /api/discord/interactions) and REST API, so
 *    there's no always-on gateway connection: slash commands and buttons come in as web requests.
 *  - /setup (server managers) opens a Candybook page where they map collections (or tokens) to roles.
 *    /panel posts a "Verify" button. /verify (or the button) opens a page where a member signs in to
 *    Candybook with their wallet; the bot then gives every role their holdings qualify for.
 *  - A worker re-checks linked members regularly and adds or removes roles as NFTs move. The bot only
 *    removes roles it gave.
 *  - Free while every rule uses collections launched on Candybook; otherwise 30 days free, then a monthly
 *    payment in $CANDYBOOK (half to the treasury, half burned, like other Candybook plans).
 *
 * Env: DISCORD_APP_ID, DISCORD_PUBLIC_KEY, DISCORD_BOT_TOKEN.
 */

export class DiscordError extends Error {}

const API = process.env.DISCORD_API_BASE || 'https://discord.com/api/v10';
const TRIAL_DAYS = 30;
const MONTH_DAYS = 30;
const LINK_MINUTES = 30;
const MAX_RULES = 25;
const RECHECK_MINUTES = 30;
export const MONTH_OPTIONS = [1, 3, 6, 12];

const MANAGE_GUILD = 1n << 5n;
const ADMINISTRATOR = 1n << 3n;
const MANAGE_ROLES = 1n << 28n;

const env = () => ({ appId: process.env.DISCORD_APP_ID || '', publicKey: process.env.DISCORD_PUBLIC_KEY || '', token: process.env.DISCORD_BOT_TOKEN || '' });
export const discordConfigured = () => {
  const e = env();
  return Boolean(e.appId && e.publicKey && e.token);
};

/** The link that adds the bot to a server (Manage Roles + slash commands). */
export const inviteUrl = () =>
  env().appId ? `https://discord.com/oauth2/authorize?client_id=${env().appId}&permissions=${MANAGE_ROLES.toString()}&integration_type=0&scope=bot%20applications.commands` : null;

// ── request signatures (Discord → us) and signed links (us → the browser) ──

/** Discord signs every interaction with ed25519 over timestamp + body. */
export function verifyInteraction(rawBody, signature, timestamp) {
  const key = env().publicKey;
  if (!key || !signature || !timestamp || !/^[0-9a-f]{128}$/i.test(signature) || !/^[0-9a-f]{64}$/i.test(key)) return false;
  try {
    return nacl.sign.detached.verify(Buffer.from(timestamp + rawBody), Buffer.from(signature, 'hex'), Buffer.from(key, 'hex'));
  } catch {
    return false;
  }
}

const linkKey = () => createHash('sha256').update('candybook:discord-link:v1').update(env().token || 'unset').digest();
const b64u = (buf) => Buffer.from(buf).toString('base64url');

/** A short-lived signed link payload: { g: guild, u: discord user, n: name, k: 'verify' | 'setup' }. */
export function signLink(data) {
  const body = b64u(JSON.stringify({ ...data, x: Date.now() + LINK_MINUTES * 60_000 }));
  return `${body}.${b64u(createHmac('sha256', linkKey()).update(body).digest())}`;
}

export function readLink(token, kind) {
  const [body, mac] = String(token ?? '').split('.');
  if (!body || !mac) throw new DiscordError('This link is broken. Run the command in Discord again.');
  const want = createHmac('sha256', linkKey()).update(body).digest();
  const got = Buffer.from(mac, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) throw new DiscordError('This link is broken. Run the command in Discord again.');
  const data = JSON.parse(Buffer.from(body, 'base64url').toString());
  if (data.k !== kind) throw new DiscordError('This link is for something else. Run the command in Discord again.');
  if (Date.now() > Number(data.x)) throw new DiscordError('This link expired. Run the command in Discord again for a fresh one.');
  if (!/^\d{5,24}$/.test(String(data.g)) || !/^\d{5,24}$/.test(String(data.u))) throw new DiscordError('This link is broken. Run the command in Discord again.');
  return data;
}

// ── Discord REST ──

export async function rest(method, path, body) {
  for (let attempt = 0; attempt < 3; attempt++) {
    let res;
    try {
      res = await fetch(`${API}${path}`, {
        method,
        headers: { Authorization: `Bot ${env().token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), 'User-Agent': 'DiscordBot (https://candybook.fun, 1.0)' },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      if (attempt === 2) throw new DiscordError("Couldn't reach Discord. Try again.");
      continue;
    }
    if (res.status === 429) {
      const d = await res.json().catch(() => ({}));
      await new Promise((r) => setTimeout(r, Math.min(5000, Math.ceil(Number(d.retry_after ?? 1) * 1000))));
      continue;
    }
    if (res.status === 204) return null;
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const e = new DiscordError(data?.message || `Discord answered ${res.status}`);
      e.status = res.status;
      e.code = data?.code;
      throw e;
    }
    return data;
  }
  throw new DiscordError('Discord is busy. Try again in a moment.');
}

// ── guilds and rules ──

async function guildRow(guildId) {
  await query('INSERT IGNORE INTO discord_guilds (guild_id) VALUES (?)', [guildId]);
  const [g] = await query('SELECT * FROM discord_guilds WHERE guild_id = ?', [guildId]);
  return g;
}

const rulesOf = (guildId) => query('SELECT * FROM discord_rules WHERE guild_id = ? ORDER BY created_at', [guildId]);

/** Billing: { state: 'free' | 'trial' | 'paid' | 'lapsed' | 'empty', until } */
export function billingOf(g, rules) {
  if (!rules.length) return { state: 'empty', until: null };
  if (rules.every((r) => Number(r.candybook))) return { state: 'free', until: null };
  const now = Date.now();
  const paid = g.paid_until ? new Date(g.paid_until).getTime() : 0;
  const trial = g.trial_until ? new Date(g.trial_until).getTime() : 0;
  if (paid > now) return { state: 'paid', until: g.paid_until };
  if (trial > now) return { state: 'trial', until: g.trial_until };
  return { state: 'lapsed', until: g.paid_until || g.trial_until };
}

/** Roles the bot can hand out: not @everyone, not managed by an integration, and below the bot's own top role. */
async function manageableRoles(guildId) {
  const [roles, me] = await Promise.all([rest('GET', `/guilds/${guildId}/roles`), rest('GET', `/guilds/${guildId}/members/${env().appId}`)]);
  const pos = new Map(roles.map((r) => [r.id, r.position]));
  const top = Math.max(0, ...(me.roles ?? []).map((id) => pos.get(id) ?? 0));
  const perms = (me.roles ?? []).reduce((a, id) => a | BigInt(roles.find((r) => r.id === id)?.permissions ?? 0), BigInt(roles.find((r) => r.id === guildId)?.permissions ?? 0));
  const canManage = (perms & MANAGE_ROLES) !== 0n || (perms & ADMINISTRATOR) !== 0n;
  return {
    canManage,
    botTop: roles.find((r) => pos.get(r.id) === top && (me.roles ?? []).includes(r.id))?.name ?? null,
    roles: roles
      .filter((r) => r.id !== guildId && !r.managed)
      .sort((a, b) => b.position - a.position)
      .map((r) => ({ id: r.id, name: r.name, color: r.color, assignable: r.position < top })),
  };
}

/** The setup page's data. */
export async function guildSetup(token, user) {
  const link = readLink(token, 'setup');
  if (!discordConfigured()) throw new DiscordError('The Discord bot is not set up on this site yet.');
  let info;
  try {
    info = await rest('GET', `/guilds/${link.g}`);
  } catch (e) {
    if (e.status === 403 || e.status === 404) throw new DiscordError('The bot is not in that server anymore. Add it again first.');
    throw e;
  }
  await guildRow(link.g);
  await query('UPDATE discord_guilds SET name = ?, icon = ?, removed = 0, owner_user_id = COALESCE(owner_user_id, ?), setup_discord_id = ? WHERE guild_id = ?', [
    String(info.name ?? '').slice(0, 100),
    info.icon ?? null,
    user.id,
    String(link.u),
    link.g,
  ]);
  const [g] = await query('SELECT * FROM discord_guilds WHERE guild_id = ?', [link.g]);
  const rules = await rulesOf(link.g);
  const roles = await manageableRoles(link.g);
  const [{ n: members }] = await query('SELECT COUNT(*) AS n FROM discord_members WHERE guild_id = ?', [link.g]);
  const s = await getSettings();
  const meta = await getTokenMeta().catch(() => ({ symbol: 'CANDYBOOK' }));
  return {
    guild: { id: link.g, name: info.name, icon: info.icon ? `https://cdn.discordapp.com/icons/${link.g}/${info.icon}.png?size=128` : null },
    rules: rules.map(ruleView),
    roles,
    members: Number(members),
    billing: { ...billingOf(g, rules), usdMonth: s.discordUsdMonth, months: MONTH_OPTIONS, trialDays: TRIAL_DAYS, symbol: meta.symbol },
    maxRules: MAX_RULES,
  };
}

function ruleView(r) {
  const min = r.kind === 'token' ? formatTokens(BigInt(r.min_amount), Number(r.token_decimals ?? 0), 4) : String(r.min_amount);
  return { id: r.id, kind: r.kind, address: r.address, label: r.label, candybook: Boolean(Number(r.candybook)), min, roleId: r.role_id, roleName: r.role_name };
}

async function tokenFacts(mint) {
  const info = await getConnection().getAccountInfo(new PublicKey(mint));
  if (!info || (!info.owner.equals(TOKEN_PROGRAM_ID) && !info.owner.equals(TOKEN_2022_PROGRAM_ID))) throw new DiscordError("That address isn't a token");
  const decimals = unpackMint(new PublicKey(mint), info, info.owner).decimals;
  let label = '';
  try {
    const a = await rawAsset(mint);
    label = String(a?.content?.metadata?.symbol || a?.content?.metadata?.name || '');
  } catch {
    // unknown to the index: use the address
  }
  return { program: info.owner.toBase58(), decimals, label: label || `${mint.slice(0, 4)}…${mint.slice(-4)}` };
}

/** Collection facts: { label, candybook } from our own rows first, then the NFT index. */
async function collectionFacts(address) {
  const [c] = await query("SELECT name, external FROM collections WHERE collection_address = ? AND status IN ('LIVE', 'ENDING', 'CLOSED', 'EXTERNAL') LIMIT 1", [address]);
  if (c) return { label: c.name, candybook: !Number(c.external) };
  let a = null;
  try {
    a = await rawAsset(address);
  } catch {
    // fall through
  }
  const name = a?.content?.metadata?.name;
  if (!a || !name) {
    // Not an asset the index knows: accept it only if some NFT is grouped under it.
    throw new DiscordError("Couldn't find that collection. Use the collection address (the on-chain collection, not a single NFT).");
  }
  return { label: String(name).slice(0, 80), candybook: false };
}

export async function addRule(token, user, input) {
  const link = readLink(token, 'setup');
  const rules = await rulesOf(link.g);
  if (rules.length >= MAX_RULES) throw new DiscordError(`Up to ${MAX_RULES} rules per server`);
  const kind = input.kind === 'token' ? 'token' : 'nft';
  let address = String(input.address ?? '').trim();
  // Candybook collection links work too: /c/<slug>
  const slug = address.replace(/^https?:\/\/[^/]+\/c\//, '').replace(/[/?#].*$/, '');
  if (kind === 'nft' && !isAddress(address)) {
    const [c] = await query("SELECT collection_address FROM collections WHERE slug = ? AND collection_address IS NOT NULL LIMIT 1", [slug]);
    if (c) address = c.collection_address;
  }
  if (!isAddress(address)) throw new DiscordError(kind === 'nft' ? 'Enter the collection address or a Candybook collection link' : 'Enter the token mint address');
  const roleId = String(input.roleId ?? '');
  const roles = await manageableRoles(link.g);
  if (!roles.canManage) throw new DiscordError('Give the Candybook bot the "Manage Roles" permission first.');
  const role = roles.roles.find((r) => r.id === roleId);
  if (!role) throw new DiscordError('Pick a role');
  if (!role.assignable) throw new DiscordError(`Move the Candybook bot's role above "${role.name}" in Server Settings → Roles, then try again.`);
  let facts;
  let min;
  if (kind === 'nft') {
    facts = await collectionFacts(address);
    min = BigInt(Math.max(1, Math.min(10000, Math.round(Number(input.min) || 1))));
  } else {
    facts = await tokenFacts(address);
    facts.candybook = false;
    const m = await getTokenMeta().catch(() => null);
    if (m && address === m.mint) facts.candybook = true; // $CANDYBOOK holder roles are free
    min = parseTokenAmount(String(input.min ?? '1'), facts.decimals);
    if (!min || min <= 0n) throw new DiscordError('Enter how many tokens a member needs');
  }
  if (rules.some((r) => r.address === address && r.role_id === roleId && String(r.min_amount) === min.toString())) throw new DiscordError('That rule already exists');
  await query(
    `INSERT INTO discord_rules (id, guild_id, kind, address, label, candybook, token_program, token_decimals, min_amount, role_id, role_name)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [randomUUID(), link.g, kind, address, String(facts.label).slice(0, 80), facts.candybook ? 1 : 0, facts.program ?? null, facts.decimals ?? null, min.toString(), role.id, role.name.slice(0, 100)]
  );
  // First outside collection: the 30-day trial starts now.
  if (!facts.candybook) await query('UPDATE discord_guilds SET trial_until = UTC_TIMESTAMP() + INTERVAL ? DAY WHERE guild_id = ? AND trial_until IS NULL', [TRIAL_DAYS, link.g]);
  // Re-check everyone already verified in this server soon.
  await query('UPDATE discord_members SET checked_at = NULL WHERE guild_id = ?', [link.g]);
  await txLog({ userId: user.id, kind: 'DISCORD', refId: link.g, stage: 'rule-add', ok: true, message: `${facts.label} → ${role.name}` });
  return guildSetup(token, user);
}

export async function deleteRule(token, user, id) {
  const link = readLink(token, 'setup');
  await query('DELETE FROM discord_rules WHERE id = ? AND guild_id = ?', [String(id ?? '').slice(0, 36), link.g]);
  await query('UPDATE discord_members SET checked_at = NULL WHERE guild_id = ?', [link.g]);
  return guildSetup(token, user);
}

// ── holdings and roles ──

/** For each rule: does `wallet` meet it? Throws if the chain can't be read (so roles are left alone). */
async function qualifies(wallet, rules) {
  const counts = new Map();
  for (const r of rules) {
    const key = `${r.kind}:${r.address}`;
    if (counts.has(key)) continue;
    if (r.kind === 'nft') counts.set(key, BigInt((await ownerAssetsInCollection(wallet, r.address)).length));
    else counts.set(key, await getTokenRaw(wallet, r.address, r.token_program));
  }
  return new Map(rules.map((r) => [r.id, counts.get(`${r.kind}:${r.address}`) >= BigInt(r.min_amount)]));
}

/**
 * Brings one member's roles in line with what their linked wallet holds. Returns
 * { state, gave: [names], kept: [names], removed: [names], missing: [{ label, roleName, min }] }.
 */
export async function syncMember(guildId, discordUserId) {
  const [g] = await query('SELECT * FROM discord_guilds WHERE guild_id = ?', [guildId]);
  const [linkRow] = await query('SELECT * FROM discord_links WHERE discord_user_id = ?', [discordUserId]);
  const rules = await rulesOf(guildId);
  const out = { state: 'ok', gave: [], kept: [], removed: [], missing: [] };
  if (!g || g.removed) return { ...out, state: 'removed' };
  const [m] = await query('SELECT * FROM discord_members WHERE guild_id = ? AND discord_user_id = ?', [guildId, discordUserId]);
  let granted = [];
  try {
    granted = m?.granted ? (typeof m.granted === 'string' ? JSON.parse(m.granted) : m.granted) : [];
  } catch {
    granted = [];
  }
  let member;
  try {
    member = await rest('GET', `/guilds/${guildId}/members/${discordUserId}`);
  } catch (e) {
    if (e.code === 10007 || e.code === 10013) {
      // Left the server.
      await query('DELETE FROM discord_members WHERE guild_id = ? AND discord_user_id = ?', [guildId, discordUserId]);
      return { ...out, state: 'left' };
    }
    if (e.code === 10004 || e.status === 403) {
      await query('UPDATE discord_guilds SET removed = 1 WHERE guild_id = ?', [guildId]);
      return { ...out, state: 'removed' };
    }
    throw e;
  }
  const has = new Set(member.roles ?? []);
  const billing = billingOf(g, rules);
  // Unpaid servers: Candybook-collection rules keep working, the rest pause (nobody loses a role over it).
  const live = billing.state === 'lapsed' ? rules.filter((r) => Number(r.candybook)) : rules;
  if (billing.state === 'lapsed') out.state = 'lapsed';
  const ok = linkRow ? await qualifies(linkRow.wallet, live) : new Map();
  const want = new Set(live.filter((r) => ok.get(r.id)).map((r) => r.role_id));
  const ruleRoles = new Set(rules.map((r) => r.role_id));
  const names = new Map(rules.map((r) => [r.role_id, r.role_name]));
  const pausedRoles = new Set(rules.filter((r) => !live.includes(r)).map((r) => r.role_id));
  const nextGranted = new Set(granted.filter((id) => ruleRoles.has(id)));

  for (const id of want) {
    if (has.has(id)) {
      out.kept.push(names.get(id));
      continue;
    }
    try {
      await rest('PUT', `/guilds/${guildId}/members/${discordUserId}/roles/${id}`);
      nextGranted.add(id);
      out.gave.push(names.get(id));
    } catch (e) {
      out.state = 'error';
      out.error = e.code === 50013 ? `The bot can't give "${names.get(id)}": move its role above that one in Server Settings → Roles.` : e.message;
    }
  }
  // Remove roles this bot gave that the wallet no longer earns (and roles from deleted rules).
  for (const id of granted) {
    if (want.has(id) || pausedRoles.has(id)) continue;
    if (!has.has(id)) {
      nextGranted.delete(id);
      continue;
    }
    try {
      await rest('DELETE', `/guilds/${guildId}/members/${discordUserId}/roles/${id}`);
      nextGranted.delete(id);
      out.removed.push(names.get(id) ?? 'a role');
    } catch {
      // try again next round
    }
  }
  for (const r of live) {
    if (!ok.get(r.id)) out.missing.push({ label: r.label, roleName: r.role_name, min: ruleView(r).min, kind: r.kind });
  }
  await query(
    `INSERT INTO discord_members (guild_id, discord_user_id, granted, checked_at) VALUES (?, ?, ?, UTC_TIMESTAMP())
     ON DUPLICATE KEY UPDATE granted = VALUES(granted), checked_at = VALUES(checked_at)`,
    [guildId, discordUserId, JSON.stringify([...nextGranted])]
  );
  return out;
}

/** The verify page: link the signed-in wallet to the Discord account, then give roles in that server. */
export async function verifyInfo(token) {
  const link = readLink(token, 'verify');
  const [g] = await query('SELECT name FROM discord_guilds WHERE guild_id = ?', [link.g]);
  const [l] = await query('SELECT wallet FROM discord_links WHERE discord_user_id = ?', [String(link.u)]);
  const rules = await rulesOf(link.g);
  return { guild: g?.name || 'your server', discordName: link.n || '', linkedWallet: l?.wallet ?? null, rules: rules.map(ruleView) };
}

export async function linkAndSync(token, user) {
  const link = readLink(token, 'verify');
  if (!isWalletAddress(user.wallet_address)) throw new DiscordError('Sign in with a Solana wallet first');
  await guildRow(link.g);
  await query(
    `INSERT INTO discord_links (discord_user_id, discord_name, user_id, wallet) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE discord_name = VALUES(discord_name), user_id = VALUES(user_id), wallet = VALUES(wallet), linked_at = UTC_TIMESTAMP()`,
    [String(link.u), String(link.n ?? '').slice(0, 100), user.id, user.wallet_address]
  );
  await query('INSERT IGNORE INTO discord_members (guild_id, discord_user_id) VALUES (?, ?)', [link.g, String(link.u)]);
  // Other servers they're verified in pick up the new wallet on their next check.
  await query('UPDATE discord_members SET checked_at = NULL WHERE discord_user_id = ?', [String(link.u)]);
  let result;
  try {
    result = await syncMember(link.g, String(link.u));
  } catch (e) {
    throw new DiscordError(e instanceof DiscordError ? e.message : "Couldn't check your NFTs right now. Your wallet is linked; roles update within the hour.");
  }
  await txLog({ userId: user.id, kind: 'DISCORD', refId: link.g, stage: 'verify', ok: true, message: `Linked ${user.wallet_address}`, details: { gave: result.gave, removed: result.removed } });
  return { wallet: user.wallet_address, ...result };
}

export async function unlink(user) {
  const rows = await query('SELECT discord_user_id FROM discord_links WHERE user_id = ?', [user.id]);
  await query('DELETE FROM discord_links WHERE user_id = ?', [user.id]);
  for (const r of rows) await query('UPDATE discord_members SET checked_at = NULL WHERE discord_user_id = ?', [r.discord_user_id]);
  return { ok: true, unlinked: rows.length };
}

// ── interactions (slash commands and the Verify button) ──

const EPHEMERAL = 64;
const reply = (content, extra = {}) => ({ type: 4, data: { content, flags: EPHEMERAL, allowed_mentions: { parse: [] }, ...extra } });
const linkButton = (label, url) => ({ type: 1, components: [{ type: 2, style: 5, label, url }] });

function canManage(i) {
  try {
    const p = BigInt(i.member?.permissions ?? '0');
    return (p & MANAGE_GUILD) !== 0n || (p & ADMINISTRATOR) !== 0n;
  } catch {
    return false;
  }
}

/**
 * Handles one interaction. Returns { body, after? }: `body` is the immediate answer, `after` an optional
 * job to run once it's sent (role checks can take longer than Discord's 3 seconds).
 */
export async function handleInteraction(i) {
  if (i.type === 1) return { body: { type: 1 } };
  const guildId = i.guild_id;
  const user = i.member?.user ?? i.user;
  if (!guildId || !user) return { body: reply('Use this in a server.') };
  const name = i.type === 2 ? i.data?.name : i.type === 3 ? i.data?.custom_id : '';
  const who = { g: String(guildId), u: String(user.id), n: String(user.global_name || user.username || '').slice(0, 60) };

  if (name === 'verify' || name === 'cb_verify') {
    await guildRow(String(guildId));
    const [l] = await query('SELECT wallet FROM discord_links WHERE discord_user_id = ?', [who.u]);
    const url = `${siteUrl}/discord/verify?t=${signLink({ ...who, k: 'verify' })}`;
    if (l) {
      await query('INSERT IGNORE INTO discord_members (guild_id, discord_user_id) VALUES (?, ?)', [who.g, who.u]);
      return {
        body: reply(`Your wallet \`${l.wallet.slice(0, 4)}…${l.wallet.slice(-4)}\` is linked. Checking your holder roles now… Want to use another wallet? Open the link.`, { components: [linkButton('Change wallet', url)] }),
        after: () => syncMember(who.g, who.u).catch(() => undefined),
      };
    }
    return { body: reply('Link your Solana wallet to get your holder roles. It opens Candybook: sign in with the wallet that holds your NFTs.', { components: [linkButton('Verify wallet', url)] }) };
  }

  if (name === 'roles') {
    const rules = await rulesOf(String(guildId));
    if (!rules.length) return { body: reply('This server has no holder roles yet. A server manager can add them with /setup.') };
    const lines = rules.map((r) => {
      const v = ruleView(r);
      return `• <@&${r.role_id}> — hold ${v.min} ${r.kind === 'nft' ? `NFT${v.min === '1' ? '' : 's'} from` : ''} **${r.label}**`;
    });
    return { body: reply(`**Holder roles in this server**\n${lines.join('\n')}\n\nRun /verify to get yours.`) };
  }

  if (name === 'setup') {
    if (!canManage(i)) return { body: reply('Only server managers can set up holder roles.') };
    const url = `${siteUrl}/discord/setup?t=${signLink({ ...who, k: 'setup' })}`;
    return { body: reply('Set up holder roles for this server: pick collections (or tokens) and the role each one gives. The link works for 30 minutes.', { components: [linkButton('Open setup', url)] }) };
  }

  if (name === 'panel') {
    if (!canManage(i)) return { body: reply('Only server managers can post the verify panel.') };
    return {
      body: {
        type: 4,
        data: {
          embeds: [
            {
              title: 'Verify your NFTs',
              description: 'Link your Solana wallet to get your holder roles. Roles update automatically as you buy or sell.',
              color: 0xe2559a,
              footer: { text: 'Candybook holder roles' },
            },
          ],
          components: [{ type: 1, components: [{ type: 2, style: 1, label: 'Verify', custom_id: 'cb_verify', emoji: { name: '🍬' } }] }],
        },
      },
    };
  }

  return { body: reply("I don't know that one. Try /verify.") };
}

/** Slash commands, registered once (Admin > Discord bot > Register commands). */
export const COMMANDS = [
  { name: 'verify', description: 'Link your wallet and get your holder roles', type: 1, contexts: [0], integration_types: [0] },
  { name: 'roles', description: 'See the holder roles this server gives', type: 1, contexts: [0], integration_types: [0] },
  { name: 'setup', description: 'Set up holder roles for this server', type: 1, contexts: [0], integration_types: [0], default_member_permissions: MANAGE_GUILD.toString() },
  { name: 'panel', description: 'Post a Verify button in this channel', type: 1, contexts: [0], integration_types: [0], default_member_permissions: MANAGE_GUILD.toString() },
];

export async function registerCommands() {
  if (!discordConfigured()) throw new DiscordError('Set DISCORD_APP_ID, DISCORD_PUBLIC_KEY and DISCORD_BOT_TOKEN first.');
  const r = await rest('PUT', `/applications/${env().appId}/commands`, COMMANDS);
  return { registered: (r ?? []).map((c) => c.name) };
}

// ── billing ──

export async function preparePayment(token, user, months) {
  const link = readLink(token, 'setup');
  const wallet = user.wallet_address;
  if (!isWalletAddress(wallet)) throw new DiscordError('Sign in with a Solana wallet first');
  const m = Number(months);
  if (!MONTH_OPTIONS.includes(m)) throw new DiscordError('Pick 1, 3, 6 or 12 months');
  const rules = await rulesOf(link.g);
  if (!rules.length || rules.every((r) => Number(r.candybook))) throw new DiscordError('Nothing to pay: holder roles for Candybook collections are free.');
  const s = await getSettings();
  const [meta, prices] = await Promise.all([getTokenMeta(), getPrices({ fresh: true })]);
  const cents = Math.round(s.discordUsdMonth * 100) * m;
  const amountRaw = centsToRaw(cents, prices.token, meta.decimals);
  const { treasury, burn } = splitFee(amountRaw, 10000);
  const bal = await getTokenRaw(wallet, meta.mint, meta.tokenProgram);
  if (bal < amountRaw) {
    const shortUsd = (Number(amountRaw - bal) / 10 ** meta.decimals) * prices.token;
    return { needTopUp: { cents: Math.max(100, Math.ceil(shortUsd * 100) + 1) } };
  }
  const mint = new PublicKey(meta.mint);
  const program = tokenProgramId(meta.tokenProgram);
  const payer = new PublicKey(wallet);
  const from = getAssociatedTokenAddressSync(mint, payer, true, program);
  const ixs = [];
  if (treasury > 0n) ixs.push(await transferIx(from, mint, getAssociatedTokenAddressSync(mint, treasuryPublicKey(), true, program), payer, treasury, meta.decimals, program));
  if (burn > 0n) ixs.push(createBurnCheckedInstruction(from, mint, payer, burn, meta.decimals, [], program));
  const built = await buildTransaction({ payer, instructions: ixs, computeUnits: 60_000, reference: true });
  const sim = await simulateTransaction(built.transaction);
  if (!sim.ok) throw new DiscordError(explainTxError(sim.err, sim.logs));
  const id = randomUUID();
  await query(
    `INSERT INTO discord_payments (id, guild_id, user_id, wallet, months, usd_cents, amount_raw, treasury_raw, burn_raw, message_hash, reference)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, link.g, user.id, wallet, m, cents, amountRaw.toString(), treasury.toString(), burn.toString(), messageHash(built.transaction), built.reference]
  );
  return {
    id,
    transaction: built.transaction,
    summary: `Holder roles for ${m} month${m === 1 ? '' : 's'}: ${formatTokens(amountRaw, meta.decimals, 2)} $${meta.symbol} (≈ $${(cents / 100).toFixed(2)}). Half goes to the Candybook treasury, half is burned.`,
  };
}

async function confirmPayment(pay, signature) {
  const r = await query("UPDATE discord_payments SET status = 'CONFIRMED', signature = ? WHERE id = ? AND status = 'PENDING'", [signature, pay.id]);
  if (!r.affectedRows) return false;
  await query(
    `UPDATE discord_guilds SET paid_until = GREATEST(COALESCE(paid_until, UTC_TIMESTAMP()), UTC_TIMESTAMP()) + INTERVAL ? DAY WHERE guild_id = ?`,
    [Number(pay.months) * MONTH_DAYS, pay.guild_id]
  );
  await query('UPDATE discord_members SET checked_at = NULL WHERE guild_id = ?', [pay.guild_id]);
  await query(
    `INSERT IGNORE INTO fee_ledger (tx_signature, kind, payer_wallet, gross_raw, fee_bps, fee_raw, treasury_raw, burn_raw, holder)
     VALUES (?, 'discord', ?, ?, 10000, ?, ?, ?, 0)`,
    [signature, pay.wallet, pay.amount_raw, pay.amount_raw, pay.treasury_raw, pay.burn_raw]
  ).catch(() => undefined);
  await txLog({ userId: pay.user_id, kind: 'DISCORD', refId: pay.guild_id, stage: 'pay', ok: true, message: `${pay.months} month(s)`, details: { signature } });
  return true;
}

export async function submitPayment(user, id, signed) {
  const [pay] = await query('SELECT * FROM discord_payments WHERE id = ? AND user_id = ?', [String(id).slice(0, 36), user.id]);
  if (!pay) throw new DiscordError('Not found');
  if (pay.status !== 'PENDING') throw new DiscordError(pay.status === 'CONFIRMED' ? 'Already paid' : pay.error ?? 'This one failed, start again');
  if (Date.now() - new Date(pay.created_at).getTime() > 3 * 60_000) {
    await query("UPDATE discord_payments SET status = 'FAILED', error = 'Expired' WHERE id = ? AND status = 'PENDING'", [pay.id]);
    throw new DiscordError('That took too long. Start again.');
  }
  let hash;
  try {
    hash = messageHash(signed);
  } catch {
    throw new DiscordError('Invalid signed transaction');
  }
  if (hash !== pay.message_hash) throw new DiscordError("That transaction doesn't match the one we prepared");
  let signature;
  try {
    signature = await sendSignedTransaction(signed, pay.wallet);
  } catch (e) {
    await query("UPDATE discord_payments SET status = 'FAILED', error = ? WHERE id = ? AND status = 'PENDING'", [String(e.message).slice(0, 300), pay.id]);
    throw new DiscordError(explainTxError(e.message, e.logs ?? []));
  }
  await confirmPayment(pay, signature);
  return { signature };
}

async function settleStalePayments() {
  const rows = await query("SELECT * FROM discord_payments WHERE status = 'PENDING' AND created_at < UTC_TIMESTAMP() - INTERVAL 150 SECOND ORDER BY created_at LIMIT 10");
  for (const pay of rows) {
    const found = await findByReference(pay.reference).catch(() => undefined);
    if (found === undefined) continue;
    if (found?.signature) await confirmPayment(pay, found.signature);
    else await query("UPDATE discord_payments SET status = 'FAILED', error = 'Not sent' WHERE id = ? AND status = 'PENDING'", [pay.id]);
  }
}

// ── worker ──

let running = false;
export async function discordTick() {
  if (running || !discordConfigured()) return;
  running = true;
  try {
    await settleStalePayments();
    const due = await query(
      `SELECT m.guild_id, m.discord_user_id FROM discord_members m
         JOIN discord_guilds g ON g.guild_id = m.guild_id AND g.removed = 0
         JOIN discord_links l ON l.discord_user_id = m.discord_user_id
        WHERE m.checked_at IS NULL OR m.checked_at < UTC_TIMESTAMP() - INTERVAL ${RECHECK_MINUTES} MINUTE
        ORDER BY m.checked_at IS NOT NULL, m.checked_at LIMIT 25`
    );
    for (const m of due) {
      try {
        await syncMember(m.guild_id, m.discord_user_id);
      } catch (e) {
        // Couldn't read holdings or reach Discord: leave the roles as they are and try later.
        await query('UPDATE discord_members SET checked_at = UTC_TIMESTAMP() - INTERVAL ? MINUTE WHERE guild_id = ? AND discord_user_id = ?', [RECHECK_MINUTES - 5, m.guild_id, m.discord_user_id]);
        console.error('[discord] sync', m.guild_id, e?.message ?? e);
      }
    }
    // Members who unlinked: take back the roles the bot gave.
    const orphans = await query(
      `SELECT m.guild_id, m.discord_user_id FROM discord_members m LEFT JOIN discord_links l ON l.discord_user_id = m.discord_user_id
        WHERE l.discord_user_id IS NULL AND m.granted IS NOT NULL AND JSON_LENGTH(m.granted) > 0 LIMIT 10`
    );
    for (const m of orphans) await syncMember(m.guild_id, m.discord_user_id).catch(() => undefined);
  } catch (e) {
    console.error('[discord] tick', e?.message ?? e);
  } finally {
    running = false;
  }
}

export function ensureDiscordWorker() {
  if (globalThis.__cbDiscordWorker) return;
  globalThis.__cbDiscordWorker = setInterval(() => discordTick(), 60_000);
  setTimeout(() => discordTick(), 15_000);
}

// ── admin ──

export async function discordAdmin() {
  const guilds = await query(
    `SELECT g.*, (SELECT COUNT(*) FROM discord_rules r WHERE r.guild_id = g.guild_id) AS rules,
            (SELECT COUNT(*) FROM discord_members m WHERE m.guild_id = g.guild_id) AS members
       FROM discord_guilds g ORDER BY g.created_at DESC LIMIT 200`
  );
  const out = [];
  for (const g of guilds) {
    const rules = await rulesOf(g.guild_id);
    out.push({ id: g.guild_id, name: g.name, removed: Boolean(g.removed), rules: Number(g.rules), members: Number(g.members), billing: billingOf(g, rules) });
  }
  const [{ n: links }] = await query('SELECT COUNT(*) AS n FROM discord_links');
  const e = env();
  return {
    configured: discordConfigured(),
    env: { DISCORD_APP_ID: Boolean(e.appId), DISCORD_PUBLIC_KEY: Boolean(e.publicKey), DISCORD_BOT_TOKEN: Boolean(e.token) },
    inviteUrl: inviteUrl(),
    interactionsUrl: `${siteUrl}/api/discord/interactions`,
    guilds: out,
    links: Number(links),
  };
}

/** Admin: add free days to a server (support, partners). */
export async function grantDays(guildId, days) {
  const d = Math.round(Number(days));
  if (!d || d < 1 || d > 3650) throw new DiscordError('Days: 1 to 3650');
  await query('UPDATE discord_guilds SET paid_until = GREATEST(COALESCE(paid_until, UTC_TIMESTAMP()), UTC_TIMESTAMP()) + INTERVAL ? DAY WHERE guild_id = ?', [d, String(guildId).slice(0, 24)]);
}
