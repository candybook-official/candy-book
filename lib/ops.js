import { spawn } from 'node:child_process';
import { createCipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { query } from './db';

/*
 * Keeping the live site healthy:
 *   - error reports: server crashes (API routes and pages) and errors people hit in the browser go to
 *     the team (Discord webhook ALERT_DISCORD_WEBHOOK and/or email ALERT_EMAIL), the same error at most
 *     once every 15 minutes with how many times it happened
 *   - a watchdog: the database and the Solana RPC are checked every few minutes; going down and coming
 *     back up are both reported
 *   - daily backups: the whole database, compressed and encrypted (AES-256-GCM, key from BACKUP_KEY),
 *     uploaded to Bunny storage under backups/. The last 14 are kept.
 */

const site = (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const G = (globalThis.__cbOps ??= { seen: new Map(), state: {}, heartbeat: 0, startedAt: Date.now() });

// ── alerts to the team ──

/** Sends a message to the team's channels. Never throws. */
export async function alertTeam(title, details = '') {
  const tasks = [];
  const hook = process.env.ALERT_DISCORD_WEBHOOK;
  if (hook) {
    tasks.push(
      fetch(hook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'Candybook alerts', content: `**${title}**${details ? `\n\`\`\`\n${String(details).slice(0, 1700)}\n\`\`\`` : ''}`.slice(0, 1990) }),
        signal: AbortSignal.timeout(10_000),
      }).catch(() => undefined)
    );
  }
  const to = process.env.ALERT_EMAIL;
  if (to) {
    tasks.push(
      import('./email')
        .then(({ sendEmail, layout }) => {
          const { html, text } = layout({ title, body: String(details).slice(0, 1500), url: '/admin', button: 'Open admin' });
          return sendEmail({ to, subject: `[Candybook] ${title}`, html, text });
        })
        .catch(() => undefined)
    );
  }
  await Promise.all(tasks);
}

export const alertsConfigured = () => Boolean(process.env.ALERT_DISCORD_WEBHOOK || process.env.ALERT_EMAIL);

const REPEAT_MS = 15 * 60_000;

/** An error worth knowing about. The same one (by message and place) is sent at most every 15 minutes. */
export function reportError(err, where = {}) {
  try {
    if (!alertsConfigured()) return;
    const message = String(err?.message ?? err ?? 'Unknown error').slice(0, 500);
    const place = where.path || where.where || 'server';
    const key = createHash('sha1').update(`${place}|${message.replace(/[0-9a-f]{8,}|\d+/gi, '#')}`).digest('hex');
    const now = Date.now();
    const seen = G.seen.get(key);
    if (seen && now - seen.at < REPEAT_MS) {
      seen.count += 1;
      return;
    }
    const repeats = seen?.count ? ` (and ${seen.count} more times since the last report)` : '';
    G.seen.set(key, { at: now, count: 0 });
    if (G.seen.size > 500) G.seen.clear();
    const stack = String(err?.stack ?? '').split('\n').slice(0, 8).join('\n');
    const details = `${stack.includes(message) ? '' : `${message}\n`}${where.digest ? `digest ${where.digest}\n` : ''}${stack || message}`;
    alertTeam(`${where.kind === 'client' ? 'Browser error' : 'Server error'} on ${place}${repeats}`, details).catch(() => undefined);
  } catch {
    // reporting must never break anything
  }
}

// ── health ──

async function checkDb() {
  const t = Date.now();
  await query('SELECT 1');
  return Date.now() - t;
}

async function checkRpc() {
  const t = Date.now();
  const { getConnection } = await import('./solana');
  await Promise.race([getConnection().getSlot('confirmed'), new Promise((_, no) => setTimeout(() => no(new Error('RPC timed out')), 8_000))]);
  return Date.now() - t;
}

/** For /api/health: { ok, db, rpc, workers, backup }. ok is false when the database is down. Cached 20s. */
export async function health() {
  if (G.health && Date.now() - G.health.at < 20_000) return G.health.value;
  const value = await checkHealth();
  G.health = { at: Date.now(), value };
  return value;
}

async function checkHealth() {
  const [db, rpc] = await Promise.all([
    checkDb().then((ms) => ({ ok: true, ms })).catch((e) => ({ ok: false, error: e.message })),
    checkRpc().then((ms) => ({ ok: true, ms })).catch((e) => ({ ok: false, error: e.message })),
  ]);
  const beat = G.heartbeat ? Math.round((Date.now() - G.heartbeat) / 1000) : null;
  const backup = await lastBackup().catch(() => null);
  return { ok: db.ok, db, rpc, workers: { lastTickSecondsAgo: beat, ok: beat == null || beat < 600 }, backup: backup ? { at: backup.at, ok: backup.ok } : null };
}

export const heartbeat = () => {
  G.heartbeat = Date.now();
};

/** Worker: checks the database and RPC; tells the team when either goes down or comes back. */
export async function runWatchdog() {
  const checks = {
    database: () => checkDb(),
    'Solana RPC': () => checkRpc(),
  };
  for (const [name, fn] of Object.entries(checks)) {
    let ok = true;
    let error = '';
    try {
      await fn();
    } catch (e) {
      ok = false;
      error = e.message;
    }
    const was = G.state[name];
    // two failed checks in a row before saying it's down (a single blip isn't worth a message)
    const fails = ok ? 0 : (G.state[`${name}:fails`] ?? 0) + 1;
    G.state[`${name}:fails`] = fails;
    if (!ok && fails === 2 && was !== 'down') {
      G.state[name] = 'down';
      await alertTeam(`🔴 ${name} is down on ${site}`, error);
    } else if (ok && was === 'down') {
      G.state[name] = 'up';
      await alertTeam(`🟢 ${name} is back up on ${site}`);
    } else if (ok) G.state[name] = 'up';
  }
  // A backup should have run in the last 36 hours (once backups are set up).
  // (Skipped while the database is failing, and for the first 2 hours after a start, when the first backup is still to come.)
  const dbFailing = (G.state['database:fails'] ?? 0) > 0;
  if (backupsConfigured() && !dbFailing && Date.now() - G.startedAt > 2 * 3600_000) {
    const last = await lastBackup().catch(() => null);
    const stale = !last || Date.now() - new Date(last.at).getTime() > 36 * 3600_000 || !last.ok;
    if (stale && G.state.backup !== 'stale') {
      G.state.backup = 'stale';
      await alertTeam('🟠 No good database backup in the last 36 hours', last?.error ?? 'Check Admin → Backups.');
    } else if (!stale) G.state.backup = 'ok';
  }
}

// ── backups ──

const KEEP = 14;
const PREFIX = 'backups';

async function setSetting(k, v) {
  await query('INSERT INTO settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [k, v]);
}

export async function lastBackup() {
  const [row] = await query("SELECT v FROM settings WHERE k = 'backup_last'");
  return row?.v ? JSON.parse(row.v) : null;
}

export const backupRunning = () => Boolean(G.backingUp);
export const backupsConfigured = () => Boolean(process.env.BACKUP_KEY && process.env.BUNNY_STORAGE_KEY && process.env.BUNNY_STORAGE_ZONE);

function bunnyCfg() {
  return { zone: process.env.BUNNY_STORAGE_ZONE, host: process.env.BUNNY_STORAGE_HOST || 'storage.bunnycdn.com', key: process.env.BUNNY_STORAGE_KEY };
}

/** The backups in storage, newest first: [{ name, size, at }]. */
export async function listBackups() {
  if (!backupsConfigured()) return [];
  const { zone, host, key } = bunnyCfg();
  const res = await fetch(`https://${host}/${zone}/${PREFIX}/`, { headers: { AccessKey: key, Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) return [];
  const list = await res.json().catch(() => []);
  return (Array.isArray(list) ? list : [])
    .filter((f) => !f.IsDirectory && /\.sql\.gz\.enc$/.test(f.ObjectName))
    .map((f) => ({ name: f.ObjectName, size: Number(f.Length), at: f.DateCreated }))
    .sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')) || b.name.localeCompare(a.name));
}

/** Streams `mysqldump` of the whole database, gzipped and encrypted, into `file`. */
async function dumpTo(file) {
  const args = ['--single-transaction', '--quick', '--routines', '--triggers', '--no-tablespaces', '--default-character-set=utf8mb4'];
  if (process.env.DB_SOCKET) args.push(`--socket=${process.env.DB_SOCKET}`);
  else args.push(`--host=${process.env.DB_HOST || '127.0.0.1'}`, `--port=${process.env.DB_PORT || 3306}`);
  args.push(`--user=${process.env.DB_USER}`, process.env.DB_NAME);
  const dump = spawn(/*turbopackIgnore: true*/ process.env.MYSQLDUMP_PATH || 'mysqldump', args, { env: { ...process.env, MYSQL_PWD: process.env.DB_PASSWORD ?? '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  dump.stderr.on('data', (d) => (stderr += d.toString()).slice(-2000));
  const exited = new Promise((ok) => dump.on('close', ok));

  // File: "CBK1" | salt (16) | iv (12) | encrypted gzip … | auth tag (16)
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(process.env.BACKUP_KEY, salt, 32);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const out = createWriteStream(file);
  out.write(Buffer.concat([Buffer.from('CBK1'), salt, iv]));
  await pipeline(dump.stdout, createGzip({ level: 6 }), cipher, out, { end: false });
  const code = await exited;
  if (code !== 0) {
    out.end();
    throw new Error(`mysqldump failed (${code}): ${stderr.trim().split('\n').pop() || 'no output'}`);
  }
  await new Promise((ok, no) => out.end(cipher.getAuthTag(), (e) => (e ? no(e) : ok())));
}

/** Makes a backup now and uploads it. Returns { name, size }. */
export async function runBackup() {
  if (!backupsConfigured()) throw new Error('Set BACKUP_KEY (and Bunny storage) in .env.local first');
  if (G.backingUp) throw new Error('A backup is already running');
  G.backingUp = true;
  try {
    return await backupNow();
  } finally {
    G.backingUp = false;
  }
}

async function backupNow() {
  const dir = path.join(os.tmpdir(), 'candybook-backup');
  await mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
  // a random part, so nobody can guess a backup's address (it's encrypted either way)
  const name = `candybook-${stamp}-${randomBytes(6).toString('hex')}.sql.gz.enc`;
  const file = path.join(dir, name);
  const started = Date.now();
  try {
    await dumpTo(file);
    const { size } = await stat(file);
    const { zone, host, key } = bunnyCfg();
    const res = await fetch(`https://${host}/${zone}/${PREFIX}/${name}`, {
      method: 'PUT',
      headers: { AccessKey: key, 'Content-Type': 'application/octet-stream', 'Content-Length': String(size) },
      body: createReadStream(file),
      duplex: 'half',
      signal: AbortSignal.timeout(15 * 60_000),
    });
    if (!res.ok && res.status !== 201) throw new Error(`Upload to storage failed (${res.status})`);
    await setSetting('backup_last', JSON.stringify({ at: new Date().toISOString(), ok: true, name, size, seconds: Math.round((Date.now() - started) / 1000) }));
    // keep the newest KEEP
    const all = await listBackups();
    for (const old of all.slice(KEEP)) {
      await fetch(`https://${host}/${zone}/${PREFIX}/${old.name}`, { method: 'DELETE', headers: { AccessKey: key }, signal: AbortSignal.timeout(20_000) }).catch(() => undefined);
    }
    return { name, size };
  } catch (e) {
    await setSetting('backup_last', JSON.stringify({ at: new Date().toISOString(), ok: false, error: e.message })).catch(() => undefined);
    await alertTeam('🔴 Database backup failed', e.message);
    throw e;
  } finally {
    await rm(file, { force: true }).catch(() => undefined);
  }
}

/** Worker: one backup a day (the first check after 20 hours since the last one). */
export async function runDailyBackup() {
  if (!backupsConfigured()) return;
  const last = await lastBackup().catch(() => null);
  if (last?.ok && Date.now() - new Date(last.at).getTime() < 20 * 3600_000) return;
  if (last && !last.ok && Date.now() - new Date(last.at).getTime() < 2 * 3600_000) return; // failed: retry in 2 hours
  if (G.backingUp) return;
  await runBackup();
}
