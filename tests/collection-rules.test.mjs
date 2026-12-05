import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAllowlist, validateCollection, firstError } from '../lib/collection-rules.mjs';

const W1 = 'Bg6sJbbnW8m1B7VW1t2Yhz6P6yGbnVYc3KX3x1gxyWfQ';
const W2 = 'So11111111111111111111111111111111111111112';
const now = new Date('2027-01-01T00:00:00Z');
const at = (h) => new Date(now.getTime() + h * 3600_000).toISOString();

const base = () => ({
  name: 'Candy Bricks',
  royaltyPct: 5,
  phases: [{ name: 'Public', startAt: null, endAt: at(24 * 7), priceUsd: 5, gate: 'public' }],
});

test('a simple collection is valid', () => {
  const { errors, value } = validateCollection(base(), { now });
  assert.deepEqual(errors, {});
  assert.equal(value.royaltyBps, 500);
  assert.equal(value.priceCents, 500);
  assert.equal(value.start.getTime(), now.getTime());
});

test('royalty: anything from 0 to 100, red above 100', () => {
  for (const ok of [0, 10, 55.5, 100]) assert.equal(validateCollection({ ...base(), royaltyPct: ok }, { now }).errors.royaltyPct, undefined, String(ok));
  assert.equal(validateCollection({ ...base(), royaltyPct: 100.5 }, { now }).errors.royaltyPct, 'Too high');
  assert.ok(validateCollection({ ...base(), royaltyPct: -1 }, { now }).errors.royaltyPct);
  assert.ok(validateCollection({ ...base(), royaltyPct: '' }, { now }).errors.royaltyPct);
  assert.equal(validateCollection({ ...base(), royaltyPct: 100 }, { now }).value.royaltyBps, 10000);
});

test('field checks: name, symbol, links', () => {
  const { errors } = validateCollection({ ...base(), name: 'x'.repeat(33), symbol: 'bad-sym', website: 'not a url', x: 'https://example.com/me' }, { now });
  assert.ok(errors.name);
  assert.ok(errors.symbol);
  assert.ok(errors.website);
  assert.ok(errors.x);
  const ok = validateCollection({ ...base(), website: 'candybook.fun', x: '@candybookfun' }, { now });
  assert.equal(ok.value.website, 'https://candybook.fun/');
  assert.equal(ok.value.x, 'https://x.com/candybookfun');
});

test('phases: times, gates, limits, no day limit, no end = never closes', () => {
  const b = base();
  b.phases = [
    { name: 'Allowlist', startAt: null, endAt: at(2), priceUsd: 3, gate: 'allowlist', allowlist: `${W1},2\n${W2}` },
    { name: 'Holders', startAt: at(2), endAt: at(4), priceUsd: 4, gate: 'token', gateMinUsd: 100, walletLimit: 3 },
    { name: 'Public', startAt: at(4), endAt: at(24 * 3), priceUsd: 5, gate: 'public', supplyCap: 500 },
  ];
  const { errors, value } = validateCollection(b, { now });
  assert.deepEqual(errors, {});
  assert.equal(value.phases[0].allowlist.length, 2);
  assert.equal(value.phases[0].allowlist[0].limit, 2);
  assert.equal(value.priceCents, 300);

  b.phases[2].endAt = at(24 * 400);
  assert.deepEqual(validateCollection(b, { now }).errors, {});
  b.phases[2].endAt = null;
  const open = validateCollection(b, { now });
  assert.deepEqual(open.errors, {});
  assert.equal(open.value.end, null);

  b.phases[2].endAt = at(24);
  b.phases[1].gate = 'nft';
  b.phases[1].gateCollection = 'nope';
  b.phases[0].allowlist = 'not-a-wallet';
  b.phases[2].name = 'allowlist';
  const e = validateCollection(b, { now }).errors;
  assert.ok(e['phases.1.gateCollection']);
  assert.ok(e['phases.0.allowlist']);
  assert.ok(e['phases.2.name']);
  assert.match(firstError(e, b), /^Allowlist: /);
});

test('an edit can keep a saved allowlist', () => {
  const b = base();
  b.phases[0] = { ...b.phases[0], gate: 'allowlist' };
  assert.ok(validateCollection(b, { now }).errors['phases.0.allowlist']);
  assert.equal(validateCollection(b, { now, existingAllowlists: new Set([0]) }).errors['phases.0.allowlist'], undefined);
});

test('payouts must be valid wallets adding up to 100', () => {
  const b = base();
  b.payouts = [
    { wallet: W1, pct: 60 },
    { wallet: W2, pct: 30 },
  ];
  assert.match(validateCollection(b, { now }).errors.payouts, /90%/);
  b.payouts[1].pct = 40;
  assert.deepEqual(validateCollection(b, { now }).errors, {});
  b.payouts[1].wallet = W1;
  assert.ok(validateCollection(b, { now }).errors['payouts.1.wallet']);
  b.payouts = [1, 2, 3, 4, 5].map(() => ({ wallet: W1, pct: 20 }));
  assert.ok(validateCollection(b, { now }).errors.payouts);
});

test('referral reward stays within its cap', () => {
  assert.equal(validateCollection({ ...base(), referralPct: 10 }, { now }).value.referralBps, 1000);
  assert.ok(validateCollection({ ...base(), referralPct: 60 }, { now }).errors.referralPct);
});

test('allowlist parsing', () => {
  const r = parseAllowlist(`wallet,limit\n${W1}, 3\n"${W2}"\nbad\n${W1}`);
  assert.deepEqual(r.bad, ['bad']);
  assert.equal(r.wallets.length, 2);
});

test('NFT standard: core by default, compressed cannot be hidden', () => {
  assert.equal(validateCollection(base(), { now }).value.standard, 'core');
  assert.equal(validateCollection({ ...base(), standard: 'legacy', hidden: true }, { now }).value.standard, 'legacy');
  assert.ok(validateCollection({ ...base(), standard: 'compressed', hidden: true }, { now }).errors.hidden);
  assert.deepEqual(validateCollection({ ...base(), standard: 'compressed' }, { now }).errors, {});
});

test('who picks the NFT: random by default; buyers pick on Core and compressed only, not hidden', () => {
  assert.equal(validateCollection(base(), { now }).value.mintMode, 'random');
  for (const standard of ['core', 'compressed']) {
    const r = validateCollection({ ...base(), standard, mintMode: 'pick' }, { now });
    assert.equal(r.errors.mintMode, undefined, standard);
    assert.equal(r.value.mintMode, 'pick');
  }
  assert.equal(validateCollection({ ...base(), standard: 'legacy', mintMode: 'pick' }, { now }).errors.mintMode, 'Not available for Metaplex Legacy');
  assert.ok(validateCollection({ ...base(), mintMode: 'pick', hidden: true }, { now }).errors.mintMode);
  assert.equal(validateCollection({ ...base(), mintMode: 'whatever' }, { now }).value.mintMode, 'random');
});

test('extra links: title + link, up to 6, empty rows ignored', async () => {
  const { validateLinks, validateDetails } = await import('../lib/collection-rules.mjs');
  const ok = validateLinks([{ label: 'Discord', url: 'discord.gg/candy' }, { label: '', url: '' }]);
  assert.deepEqual(ok.errors, {});
  assert.deepEqual(ok.value, [{ icon: null, label: 'Discord', url: 'https://discord.gg/candy' }]);
  assert.ok(validateLinks([{ label: '', url: 'https://t.me/x' }]).errors['links.0.label']);
  assert.ok(validateLinks([{ label: 'Site', url: 'not a link' }]).errors['links.0.url']);
  assert.ok(validateLinks(Array.from({ length: 7 }, () => ({ label: 'a', url: 'a.com' }))).errors.links);
  assert.equal(validateCollection({ ...base(), links: [{ label: 'Telegram', url: 't.me/candy' }] }, { now }).value.links[0].url, 'https://t.me/candy');
  const d = validateDetails({ description: 'Hi', website: 'candybook.fun', x: '@candy', links: [] });
  assert.deepEqual(d.errors, {});
  assert.equal(d.value.x, 'https://x.com/candy');
});

test('links with a brand icon need no title; unknown icons are dropped', async () => {
  const { validateLinks } = await import('../lib/collection-rules.mjs');
  const { brandFor } = await import('../lib/brand-icons.mjs');
  const r = validateLinks([{ icon: 'discord', label: '', url: 'discord.gg/candy' }]);
  assert.deepEqual(r.errors, {});
  assert.equal(r.value[0].icon, 'discord');
  assert.ok(validateLinks([{ icon: 'not-a-brand', label: '', url: 'a.com' }]).errors['links.0.label']);
  assert.equal(brandFor('https://www.youtube.com/@candy')?.id, 'youtube');
  assert.equal(brandFor('https://candybook.fun'), null);
});
