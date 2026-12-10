#!/usr/bin/env node
// Turns a Candybook backup (candybook-….sql.gz.enc, downloaded from Bunny storage → backups/) back into
// plain SQL. Needs the same BACKUP_KEY the site used (read from .env.local, or the environment).
//
//   node scripts/backup-decrypt.mjs candybook-2026-12-10-03-14-ab12cd34ef56.sql.gz.enc
//   → writes candybook-2026-12-10-03-14-ab12cd34ef56.sql next to it
//
// Restore into a database:  mysql -u <user> -p <database> < candybook-….sql
import { createDecipheriv, scryptSync } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, readFileSync } from 'node:fs';
import { open, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';

const file = process.argv[2];
if (!file) {
  console.error('Usage: node scripts/backup-decrypt.mjs <backup .sql.gz.enc file> [output .sql]');
  process.exit(1);
}

let key = process.env.BACKUP_KEY;
if (!key) {
  const envFile = path.join(process.cwd(), '.env.local');
  if (existsSync(envFile)) {
    const line = readFileSync(envFile, 'utf8').split('\n').find((l) => /^\s*BACKUP_KEY\s*=/.test(l));
    if (line) key = line.replace(/^\s*BACKUP_KEY\s*=\s*/, '').trim().replace(/^(['"])(.*)\1$/, '$2');
  }
}
if (!key) {
  console.error('BACKUP_KEY not found. Run this from the site folder (with .env.local) or set BACKUP_KEY=… first.');
  process.exit(1);
}

const { size } = await stat(file);
const fh = await open(file, 'r');
const head = Buffer.alloc(32);
await fh.read(head, 0, 32, 0);
const tag = Buffer.alloc(16);
await fh.read(tag, 0, 16, size - 16);
await fh.close();
if (head.subarray(0, 4).toString() !== 'CBK1') {
  console.error('This is not a Candybook backup file.');
  process.exit(1);
}
const salt = head.subarray(4, 20);
const iv = head.subarray(20, 32);
const decipher = createDecipheriv('aes-256-gcm', scryptSync(key, salt, 32), iv);
decipher.setAuthTag(tag);

const out = process.argv[3] || file.replace(/\.gz\.enc$/, '').replace(/\.enc$/, '') + (/\.sql$/.test(file.replace(/\.gz\.enc$/, '')) ? '' : '.sql');
try {
  await pipeline(createReadStream(file, { start: 32, end: size - 17 }), decipher, createGunzip(), createWriteStream(out));
  console.log(`Done: ${out}`);
} catch (e) {
  await rm(out, { force: true });
  // A wrong key turns the data into noise, so it fails as bad gzip or a bad auth tag.
  const badKey = /auth|header check|invalid|unexpected end|Z_DATA_ERROR/i.test(`${e.message} ${e.code ?? ''}`);
  console.error(badKey ? 'Wrong BACKUP_KEY, or the file is damaged.' : `Failed: ${e.message}`);
  process.exit(1);
}
