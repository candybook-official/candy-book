import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import { inspectCollectionZip, imageMime } from '../lib/zip.mjs';

// Minimal zip writer (stored, no compression) so the tests need no extra packages.
function makeZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content);
    const nameBuf = Buffer.from(name);
    const crc = crc32(data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

async function check(files) {
  const dir = await mkdtemp(path.join(tmpdir(), 'cbzip-'));
  const file = path.join(dir, 'c.zip');
  await writeFile(file, makeZip(files));
  try {
    return await inspectCollectionZip(file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const meta = (name, extra = {}) => JSON.stringify({ name, ...extra });

test('a valid collection', async () => {
  const r = await check({
    'images/0.png': 'a',
    'images/1.webp': 'bb',
    'images/2.GIF': 'ccc',
    'metadata/0.json': meta('Brick #1', { attributes: [{ trait_type: 'Hat', value: 'Crown' }, { bad: 1 }] }),
    'metadata/1.json': meta('Brick #2'),
    'metadata/2.json': meta('Brick #3'),
    'collection.png': 'cover',
    'collection.json': meta('Bricks'),
    'banner.jpg': 'wide',
    'hidden.webp': 'secret',
  });
  assert.equal(r.ok, true, r.errors.join('; '));
  assert.equal(r.banner.mime, 'image/jpeg');
  assert.equal(r.hidden.mime, 'image/webp');
  assert.equal(r.supply, 3);
  assert.equal(r.items[1].imageMime, 'image/webp');
  assert.equal(r.items[2].imageMime, 'image/gif');
  assert.deepEqual(r.items[0].attributes, [{ trait_type: 'Hat', value: 'Crown' }]);
  assert.equal(r.collectionMeta.name, 'Bricks');
});

test('a wrapping folder and macOS junk are ignored', async () => {
  const r = await check({
    'my-drop/images/0.jpg': 'a',
    'my-drop/metadata/0.json': meta('One'),
    'my-drop/collection.jpeg': 'c',
    '__MACOSX/my-drop/._collection.jpeg': 'x',
    'my-drop/.DS_Store': 'x',
  });
  assert.equal(r.ok, true, r.errors.join('; '));
  assert.equal(r.supply, 1);
  assert.equal(r.collectionImage.mime, 'image/jpeg');
});

test('gaps, missing metadata and a missing cover are reported', async () => {
  const r = await check({
    'images/0.png': 'a',
    'images/2.png': 'a',
    'metadata/0.json': meta('A'),
    'metadata/2.json': meta('C'),
    'metadata/5.json': meta('F'),
  });
  assert.equal(r.ok, false);
  const all = r.errors.join('\n');
  assert.match(all, /collection\.png/);
  assert.match(all, /images\/1 is missing/);
  assert.match(all, /metadata\/1\.json is missing/);
  assert.match(all, /metadata\/5\.json has no matching image/);
});

test('names over 32 bytes and bad JSON are rejected', async () => {
  const r = await check({
    'images/0.png': 'a',
    'images/1.png': 'a',
    'images/2.png': 'a',
    'metadata/0.json': meta('x'.repeat(33)),
    'metadata/1.json': '{nope',
    'metadata/2.json': JSON.stringify({ description: 'no name' }),
    'collection.png': 'c',
  });
  assert.equal(r.ok, false);
  const all = r.errors.join('\n');
  assert.match(all, /longer than 32/);
  assert.match(all, /metadata\/1\.json isn't valid JSON/);
  assert.match(all, /metadata\/2\.json needs a "name"/);
});

test('unknown file types and non-zips', async () => {
  const r = await check({ 'images/0.psd': 'a', 'metadata/0.json': meta('A'), 'collection.png': 'c' });
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /psd isn't an image format/);
  const dir = await mkdtemp(path.join(tmpdir(), 'cbzip-'));
  const f = path.join(dir, 'x.zip');
  await writeFile(f, 'not a zip');
  assert.deepEqual((await inspectCollectionZip(f)).errors, ["This isn't a valid zip file."]);
  await rm(dir, { recursive: true, force: true });
});

test('every common image format is accepted', () => {
  for (const ext of ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'bmp', 'tiff', 'heic', 'ico', 'PNG']) {
    assert.ok(imageMime(ext), ext);
  }
  assert.equal(imageMime('exe'), null);
});
