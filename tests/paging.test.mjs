import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageInfo, pageList, pageParams } from '../lib/paging.mjs';

test('page params: defaults, caps at 100, never below 1', () => {
  assert.deepEqual(pageParams('/x'), { page: 1, limit: 24, offset: 0 });
  assert.deepEqual(pageParams('/x?page=3&limit=50'), { page: 3, limit: 50, offset: 100 });
  assert.equal(pageParams('/x?limit=5000').limit, 100);
  assert.equal(pageParams('/x?page=-4').page, 1);
  assert.equal(pageParams('/x?limit=abc', { size: 12 }).limit, 12);
});

test('page info', () => {
  assert.deepEqual(pageInfo(0, 1, 24), { total: 0, page: 1, limit: 24, pages: 1 });
  assert.equal(pageInfo(1000, 1, 24).pages, 42);
});

test('page list: 1 … around current … last', () => {
  assert.deepEqual(pageList(1, 1), [1]);
  assert.deepEqual(pageList(1, 5), [1, 2, null, 5]);
  assert.deepEqual(pageList(5, 10), [1, null, 4, 5, 6, null, 10]);
  assert.deepEqual(pageList(10, 10), [1, null, 9, 10]);
  assert.deepEqual(pageList(2, 3), [1, 2, 3]);
});
