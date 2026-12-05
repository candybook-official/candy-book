import { test } from 'node:test';
import assert from 'node:assert/strict';
import { curvePriceCents, curvePreview, poolShare } from '../lib/curve.mjs';
import { validateCollection } from '../lib/collection-rules.mjs';

test('linear curve: each NFT adds the step of the start price', () => {
  assert.equal(curvePriceCents(500, 200, 0), 500);
  assert.equal(curvePriceCents(500, 200, 1), 510);
  assert.equal(curvePriceCents(500, 200, 499), 5490);
  assert.equal(curvePriceCents(500, 200, 999), 10490);
  assert.deepEqual(curvePreview(500, 200, 1000).map((p) => p.cents), [500, 5490, 10490]);
});

test('the pool gets exactly half (rounded down)', () => {
  assert.equal(poolShare(1001n), 500n);
  assert.equal(poolShare(0n), 0n);
});

test('selling back in any order never pays more than the pool received', () => {
  // Each purchase leaves its pool half as a row; each sale pays out one row. The pool's total can't go below 0.
  const rows = [];
  let pool = 0n;
  const buy = (n) => {
    const price = BigInt(curvePriceCents(500, 200, n)) * 10n ** 6n; // pretend tokens
    const half = poolShare(price);
    rows.push(half);
    pool += half;
  };
  for (let n = 0; n < 50; n++) buy(n);
  while (rows.length) {
    pool -= rows.pop();
    assert.ok(pool >= 0n);
  }
  assert.equal(pool, 0n);
});

const now = new Date('2027-01-01T00:00:00Z');
const base = () => ({ name: 'Curve', royaltyPct: 5, phases: [{ name: 'Public', startAt: null, endAt: null, gate: 'public' }] });

test('curve pricing: start price required, step defaults to 2%, phase prices not needed', () => {
  const r = validateCollection({ ...base(), pricing: 'curve', curveStartUsd: '5' }, { now });
  assert.deepEqual(r.errors, {});
  assert.equal(r.value.curveStartCents, 500);
  assert.equal(r.value.curveStepBps, 200);
  assert.equal(r.value.phases[0].priceCents, 500);
  assert.ok(validateCollection({ ...base(), pricing: 'curve' }, { now }).errors.curveStartUsd);
  assert.ok(validateCollection({ ...base(), pricing: 'curve', curveStartUsd: 5, curveStepPct: 0 }, { now }).errors.curveStepPct);
  assert.ok(validateCollection({ ...base(), pricing: 'curve', curveStartUsd: 5, hidden: true }, { now }).errors.pricing);
  assert.ok(validateCollection({ ...base() }, { now }).errors['phases.0.priceUsd'], 'fixed pricing still needs a phase price');
});

test('protected launch is an opt-in flag', () => {
  assert.equal(validateCollection({ ...base(), pricing: 'curve', curveStartUsd: 5 }, { now }).value.escrow, false);
  assert.equal(validateCollection({ ...base(), pricing: 'curve', curveStartUsd: 5, escrow: true }, { now }).value.escrow, true);
});
