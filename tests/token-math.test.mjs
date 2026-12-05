import test from 'node:test';
import assert from 'node:assert/strict';
import { centsToRaw, usdToLamports, formatTokens, parseTokenAmount, scalePrice } from '../lib/token-math.mjs';

test('centsToRaw rounds up and never undercharges', () => {
  // $10.00 at $0.0001 with 6 decimals = 100,000 tokens
  assert.equal(centsToRaw(1000, 0.0001, 6), 100_000_000_000n);
  // $1 at $3 with 0 decimals -> 1 (rounded up from 0.33)
  assert.equal(centsToRaw(100, 3, 0), 1n);
});

test('usdToLamports at $150/SOL', () => {
  assert.equal(usdToLamports(150, 150), 1_000_000_000n);
  assert.equal(usdToLamports(27.5, 150), 183_333_333n);
});

test('formatTokens / parseTokenAmount round trip', () => {
  assert.equal(formatTokens(1234567890000n, 6), '1,234,567.89');
  assert.equal(parseTokenAmount('1,234,567.89', 6), 1234567890000n);
  assert.equal(parseTokenAmount('1.1234567', 6), null);
  assert.equal(parseTokenAmount('abc', 6), null);
});

test('scalePrice rejects bad prices', () => {
  assert.throws(() => scalePrice(0));
  assert.throws(() => scalePrice(NaN));
});
