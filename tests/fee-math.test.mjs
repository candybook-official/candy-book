import test from 'node:test';
import assert from 'node:assert/strict';
import { computeFeeBps, splitFee, usdToRaw } from '../lib/fee-math.mjs';

const base = { thresholdUsd: 100, baseBps: 250, holderBps: 150 };

test('non-holder pays 2.5%', () => {
  const r = computeFeeBps({ ...base, balanceUi: 1000, priceUsd: 0.01 }); // $10
  assert.equal(r.holder, false);
  assert.equal(r.feeBps, 250);
  assert.equal(r.shortfallUsd, 90);
});

test('exactly $100 counts as holder', () => {
  const r = computeFeeBps({ ...base, balanceUi: 10000, priceUsd: 0.01 });
  assert.equal(r.holder, true);
  assert.equal(r.feeBps, 150);
});

test('price drop removes holder status on the next check', () => {
  const before = computeFeeBps({ ...base, balanceUi: 20000, priceUsd: 0.01 }); // $200
  const after = computeFeeBps({ ...base, balanceUi: 20000, priceUsd: 0.004 }); // $80
  assert.equal(before.feeBps, 150);
  assert.equal(after.feeBps, 250);
});

test('missing price never grants the discount', () => {
  const r = computeFeeBps({ ...base, balanceUi: 1e12, priceUsd: 0 });
  assert.equal(r.holder, false);
  assert.equal(r.feeBps, 250);
});

test('fee split: treasury + burn === fee, burn takes the odd unit', () => {
  const r = splitFee(1001n, 250); // fee = 25
  assert.equal(r.fee, 25n);
  assert.equal(r.treasury, 12n);
  assert.equal(r.burn, 13n);
  assert.equal(r.net, 976n);
  assert.equal(r.treasury + r.burn, r.fee);
});

test('fee split rejects bad input', () => {
  assert.throws(() => splitFee(-1n, 250));
  assert.throws(() => splitFee(100n, 20000));
});

test('$100 edge with float noise still counts', () => {
  const r = computeFeeBps({ ...base, balanceUi: 1000, priceUsd: 0.1 }); // 1000 * 0.1 = 100.00000000000001
  assert.equal(r.holder, true);
  const r2 = computeFeeBps({ ...base, balanceUi: 3, priceUsd: 33.333333333333336 });
  assert.equal(r2.holder, true);
});

test('USD to raw rounds up', () => {
  // $10 at $0.0001 with 6 decimals = 100,000 tokens = 100,000,000,000 raw
  assert.equal(usdToRaw(10, 0.0001, 6), 100_000_000_000n);
  assert.equal(usdToRaw(1, 3, 0), 1n);
});
