import bs58 from 'bs58';
import { brandIcon } from './brand-icons.mjs';

/*
 * Collection form rules, shared by the create page (live field checks) and the server (final say).
 * validateCollection(body) -> { errors: { 'field.path': 'message' }, value: normalised }
 */

export const MAX_PHASES = 10;
export const MAX_PAYOUTS = 4;
export const MAX_REFERRAL_PCT = 50;
export const GATES = ['public', 'allowlist', 'nft', 'token'];
export const STANDARDS = ['core', 'legacy', 'compressed'];
export const MINT_MODES = ['random', 'pick'];
export const MAX_LINKS = 6;
export const PRICING = ['fixed', 'curve'];


export const byteLength = (s) => new TextEncoder().encode(String(s)).length;

/**
 * A Solana name like "devswitch.sol" or "devswitch.sns" (subdomains too: "pay.devswitch.sol"). Forms accept
 * these wherever they take a wallet; the server turns them into addresses (lib/sns.js) before using them.
 */
export function isDomainName(v) {
  if (typeof v !== 'string' || v.length < 5 || v.length > 120) return false;
  return /^(?:[^\s.,;:/\\@#?&=+]+\.)+(?:sol|sns)$/i.test(v.trim());
}

/** A wallet address or a Solana name. */
export const isWalletOrName = (v) => isAddress(v) || isDomainName(v);

export function isAddress(v) {
  if (typeof v !== 'string' || v.length < 32 || v.length > 44) return false;
  try {
    return bs58.decode(v).length === 32;
  } catch {
    return false;
  }
}

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const blank = (v) => v == null || (typeof v === 'string' && v.trim() === '');

function num(v) {
  if (blank(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

export function normaliseUrl(v) {
  const s = str(v, 200);
  if (!s) return { value: null };
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) throw new Error();
    return { value: u.toString().slice(0, 200) };
  } catch {
    return { error: "This isn't a valid link" };
  }
}

export function normaliseX(v) {
  const s = str(v, 200);
  if (!s) return { value: null };
  const handle = /^@?([A-Za-z0-9_]{1,15})$/.exec(s)?.[1];
  if (handle) return { value: `https://x.com/${handle}` };
  const m = /^(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/?$/i.exec(s);
  if (m) return { value: `https://x.com/${m[1]}` };
  return { error: 'Use @yourname or https://x.com/yourname' };
}

/**
 * Extra links on the collection page: [{ icon, label, url }], up to MAX_LINKS. A link shows its brand
 * icon when it has one (label optional, used as the tooltip); otherwise its label.
 * Errors keyed links.i.label / links.i.url.
 */
export function validateLinks(list) {
  const e = {};
  const value = [];
  const links = Array.isArray(list) ? list : [];
  if (links.length > MAX_LINKS) e.links = `Up to ${MAX_LINKS} links`;
  links.slice(0, MAX_LINKS).forEach((l, i) => {
    const label = str(l?.label, 40);
    const rawUrl = str(l?.url, 200);
    const icon = typeof l?.icon === 'string' && brandIcon(l.icon) ? l.icon : null;
    if (!label && !rawUrl) return; // empty row: ignored
    if (!label && !icon) e[`links.${i}.label`] = 'Pick an icon or give this link a title';
    else if (label.length > 24) e[`links.${i}.label`] = 'Too long (24 characters max)';
    const url = normaliseUrl(rawUrl);
    if (!rawUrl) e[`links.${i}.url`] = 'Paste the link';
    else if (url.error) e[`links.${i}.url`] = url.error;
    value.push({ icon, label: label.slice(0, 24), url: url.value ?? '' });
  });
  return { errors: e, value };
}

/** What a creator can change after launch: description, website, X and extra links. */
export function validateDetails(b = {}) {
  const e = {};
  const v = {};
  const description = typeof b.description === 'string' ? b.description.trim() : '';
  if (description.length > 2000) e.description = 'Too long (2,000 characters max)';
  v.description = description.slice(0, 2000) || null;
  const web = normaliseUrl(b.website);
  if (web.error) e.website = web.error;
  v.website = web.value ?? null;
  const x = normaliseX(b.x);
  if (x.error) e.x = x.error;
  v.x = x.value ?? null;
  const links = validateLinks(b.links);
  Object.assign(e, links.errors);
  v.links = links.value;
  return { errors: e, value: v };
}

/** Allowlist text: one wallet per line, optionally ",limit" after it. */
export function parseAllowlist(text) {
  const wallets = new Map();
  const bad = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const cols = line.split(/[,;\t ]+/).map((c) => c.trim().replace(/^"|"$/g, '')).filter(Boolean);
    const first = cols[0];
    if (!first || /^(wallet|address)$/i.test(first)) continue;
    if (!isWalletOrName(first)) {
      bad.push(first);
      continue;
    }
    const lim = cols[1] != null && /^\d+$/.test(cols[1]) && Number(cols[1]) > 0 ? Number(cols[1]) : null;
    wallets.set(first, lim);
  }
  return { wallets: [...wallets].map(([wallet, limit]) => ({ wallet, limit })), bad };
}

function parseDate(v) {
  if (blank(v)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? 'bad' : d;
}

function positiveInt(v, max) {
  const n = num(v);
  if (n === null) return { value: null };
  if (!Number.isInteger(n) || n < 1 || n > max) return { error: 'Enter a whole number, at least 1' };
  return { value: n };
}

/**
 * @param b form body
 * @param opts.now current time; opts.existingAllowlists Set of phase indexes that already have a saved list (edits)
 */
export function validateCollection(b = {}, { now = new Date(), existingAllowlists = new Set() } = {}) {
  const e = {};
  const v = {};

  const name = str(b.name, 64);
  if (!name) e.name = 'Give your collection a name';
  else if (byteLength(name) > 32) e.name = 'Too long (32 characters max)';
  v.name = name;

  const symbol = str(b.symbol, 20).toUpperCase();
  if (symbol && !/^[A-Z0-9]{1,10}$/.test(symbol)) e.symbol = 'Letters and numbers only, up to 10';
  v.symbol = symbol;

  const description = typeof b.description === 'string' ? b.description.trim() : '';
  if (description.length > 2000) e.description = 'Too long (2,000 characters max)';
  v.description = description.slice(0, 2000) || null;

  const web = normaliseUrl(b.website);
  if (web.error) e.website = web.error;
  v.website = web.value ?? null;
  const x = normaliseX(b.x);
  if (x.error) e.x = x.error;
  v.x = x.value ?? null;

  const royalty = num(b.royaltyPct);
  if (royalty === null) e.royaltyPct = 'Enter a percentage (0 for none)';
  else if (Number.isNaN(royalty) || royalty < 0) e.royaltyPct = 'Enter a valid percentage';
  else if (royalty > 100) e.royaltyPct = 'Too high';
  v.royaltyBps = Number.isFinite(royalty) ? Math.round(Math.min(Math.max(royalty, 0), 100) * 100) : 0;

  const mpw = positiveInt(b.maxPerWallet, 100_000);
  if (mpw.error) e.maxPerWallet = mpw.error;
  v.maxPerWallet = mpw.value ?? null;

  v.standard = STANDARDS.includes(b.standard) ? b.standard : 'core';
  v.hidden = Boolean(b.hidden);
  if (v.hidden && v.standard === 'compressed') e.hidden = 'Not available for compressed NFTs';
  // Pricing: a fixed price per phase, or a bonding curve (start price + step per NFT minted).
  v.pricing = PRICING.includes(b.pricing) ? b.pricing : 'fixed';
  const curve = v.pricing === 'curve';
  if (curve) {
    const start = num(b.curveStartUsd);
    if (start === null) e.curveStartUsd = 'Enter the starting price';
    else if (Number.isNaN(start) || start < 0.01) e.curveStartUsd = 'At least $0.01';
    else if (start > 100_000) e.curveStartUsd = 'Too high';
    v.curveStartCents = Number.isFinite(start) && start > 0 ? Math.round(start * 100) : 0;
    const step = blank(b.curveStepPct) ? 2 : num(b.curveStepPct);
    if (Number.isNaN(step) || step < 0.01) e.curveStepPct = 'At least 0.01%';
    else if (step > 100) e.curveStepPct = 'Up to 100%';
    v.curveStepBps = Number.isFinite(step) ? Math.round(Math.min(Math.max(step, 0.01), 100) * 100) : 200;
    if (v.hidden) e.pricing = "A hidden mint can't use a bonding curve";
  } else {
    v.curveStartCents = null;
    v.curveStepBps = null;
  }
  v.escrow = Boolean(b.escrow);
  v.mintMode = MINT_MODES.includes(b.mintMode) ? b.mintMode : 'random';
  if (v.mintMode === 'pick' && v.standard === 'legacy') e.mintMode = 'Not available for Metaplex Legacy';
  else if (v.mintMode === 'pick' && v.hidden) e.mintMode = "Buyers can't pick while the art is hidden";

  const ref = num(b.referralPct);
  if (ref !== null && (Number.isNaN(ref) || ref < 0)) e.referralPct = 'Enter a valid percentage';
  else if (ref !== null && ref > MAX_REFERRAL_PCT) e.referralPct = `Too high (${MAX_REFERRAL_PCT}% max)`;
  v.referralBps = ref && Number.isFinite(ref) ? Math.round(Math.min(ref, MAX_REFERRAL_PCT) * 100) : 0;

  const links = validateLinks(b.links);
  Object.assign(e, links.errors);
  v.links = links.value;

  // payouts
  const payouts = Array.isArray(b.payouts) ? b.payouts : [];
  if (payouts.length > MAX_PAYOUTS) e.payouts = `Up to ${MAX_PAYOUTS} wallets`;
  v.payouts = [];
  const seen = new Set();
  let sum = 0;
  payouts.slice(0, MAX_PAYOUTS).forEach((p, i) => {
    const wallet = str(p?.wallet, 64);
    if (!isWalletOrName(wallet)) e[`payouts.${i}.wallet`] = "This isn't a Solana wallet address or .sol name";
    else if (seen.has(wallet)) e[`payouts.${i}.wallet`] = 'This wallet is already listed';
    seen.add(wallet);
    const pct = num(p?.pct);
    if (pct === null || !Number.isInteger(pct) || pct < 1 || pct > 100) e[`payouts.${i}.pct`] = 'Whole number from 1 to 100';
    else sum += pct;
    v.payouts.push({ wallet, pct: Number.isInteger(pct) ? pct : 0 });
  });
  if (payouts.length && !e.payouts && sum !== 100 && !Object.keys(e).some((k) => k.startsWith('payouts.'))) {
    e.payouts = `Shares add up to ${sum}%; they must add up to 100%`;
  }

  // phases
  const phases = Array.isArray(b.phases) ? b.phases : [];
  if (!phases.length) e.phases = 'Add at least one mint phase';
  if (phases.length > MAX_PHASES) e.phases = `Up to ${MAX_PHASES} phases`;
  v.phases = [];
  const names = new Set();
  phases.slice(0, MAX_PHASES).forEach((p, i) => {
    const k = (f) => `phases.${i}.${f}`;
    const pname = str(p?.name, 40);
    if (!pname) e[k('name')] = 'Name this phase';
    else if (pname.length > 24) e[k('name')] = 'Too long (24 characters max)';
    else if (names.has(pname.toLowerCase())) e[k('name')] = 'Two phases have this name';
    names.add(pname.toLowerCase());

    let start = parseDate(p?.startAt);
    if (start === 'bad') e[k('startAt')] = "This isn't a valid date";
    if (start === null) {
      if (i === 0) start = now;
      else e[k('startAt')] = 'Pick when this phase starts';
    }
    if (start instanceof Date && start.getTime() < now.getTime() - 10 * 60_000) e[k('startAt')] = "Can't be in the past";

    // No end = the phase stays open until the collection sells out or the creator ends the mint.
    const end = parseDate(p?.endAt);
    if (end === 'bad') e[k('endAt')] = 'Enter how long this phase lasts';
    else if (end && start instanceof Date && end.getTime() - start.getTime() < 5 * 60_000) e[k('endAt')] = 'A phase must last at least 5 minutes';

    // On a bonding curve the curve sets the price, not the phase.
    const price = curve ? v.curveStartCents / 100 : num(p?.priceUsd);
    if (!curve) {
      if (price === null) e[k('priceUsd')] = 'Enter a price (0 for free)';
      else if (Number.isNaN(price) || price < 0) e[k('priceUsd')] = 'Enter a valid price';
      else if (price > 100_000) e[k('priceUsd')] = 'Too high';
    }

    const wl = positiveInt(p?.walletLimit, 100_000);
    if (wl.error) e[k('walletLimit')] = wl.error;
    const cap = positiveInt(p?.supplyCap, 10_000_000);
    if (cap.error) e[k('supplyCap')] = cap.error;

    const gate = GATES.includes(p?.gate) ? p.gate : 'public';
    let allowlist = null;
    let gateCollection = null;
    let gateMinUsd = null;
    if (gate === 'allowlist') {
      if (p?.allowlist == null) {
        if (!existingAllowlists.has(i)) e[k('allowlist')] = 'Add the allowlisted wallets';
      } else {
        const parsed = parseAllowlist(p.allowlist);
        if (parsed.bad.length) e[k('allowlist')] = `Not wallet addresses or .sol names: ${parsed.bad.slice(0, 3).join(', ')}${parsed.bad.length > 3 ? '…' : ''}`;
        else if (!parsed.wallets.length) e[k('allowlist')] = 'Add the allowlisted wallets';
        allowlist = parsed.wallets;
      }
    } else if (gate === 'nft') {
      gateCollection = str(p?.gateCollection, 64);
      if (!isAddress(gateCollection)) e[k('gateCollection')] = "Paste the collection's address";
    } else if (gate === 'token') {
      const min = num(p?.gateMinUsd);
      if (min === null || Number.isNaN(min) || min < 1) e[k('gateMinUsd')] = 'Enter a dollar amount, at least 1';
      else if (min > 1_000_000) e[k('gateMinUsd')] = 'Too high';
      gateMinUsd = Number.isFinite(min) ? Math.round(min) : null;
    }

    v.phases.push({
      name: pname.slice(0, 24),
      start: start instanceof Date ? start : null,
      end: end instanceof Date ? end : null,
      priceCents: Number.isFinite(price) ? Math.round(price * 100) : 0,
      walletLimit: wl.value ?? null,
      supplyCap: cap.value ?? null,
      gate,
      allowlist,
      gateCollection,
      gateMinUsd,
    });
  });

  const starts = v.phases.map((p) => p.start).filter(Boolean);
  v.start = starts.length ? new Date(Math.min(...starts.map((d) => d.getTime()))) : now;
  // The mint closes after its last phase; if any phase has no end, it never closes on its own.
  v.end = v.phases.length && v.phases.every((p) => p.end) ? new Date(Math.max(...v.phases.map((p) => p.end.getTime()))) : null;
  if (v.end && v.end.getTime() < now.getTime() + 3600_000) e.phases = 'The mint must stay open for at least another hour';
  v.priceCents = v.phases.length ? Math.min(...v.phases.map((p) => p.priceCents)) : 0;
  return { errors: e, value: v };
}

/** First error as one readable line (server responses). */
export function firstError(errors, body) {
  const [key, msg] = Object.entries(errors)[0] ?? [];
  if (!key) return null;
  const m = /^phases\.(\d+)\./.exec(key);
  if (m) {
    const phase = body?.phases?.[Number(m[1])]?.name || `Phase ${Number(m[1]) + 1}`;
    return `${phase}: ${msg}`;
  }
  const label = { pricing: 'Pricing', curveStartUsd: 'Starting price', curveStepPct: 'Price step', links: 'Links', hidden: 'Hidden mint', mintMode: 'Who picks the NFT', name: 'Name', symbol: 'Symbol', description: 'Description', website: 'Website', x: 'X', royaltyPct: 'Royalty', maxPerWallet: 'Max per wallet', referralPct: 'Referral reward', payouts: 'Payouts' }[key.split('.')[0]];
  return label ? `${label}: ${msg}` : msg;
}
