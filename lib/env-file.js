import { spawn } from 'node:child_process';
import { chmod, copyFile, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

/*
 * Changes values in the server's .env.local (admin panel → Environment) and restarts the app under
 * pm2, so the new values are read on start-up. Nothing else in the file is touched, and a backup
 * copy is kept next to it.
 */

const ENV_FILE = () => path.join(/*turbopackIgnore: true*/ process.cwd(), '.env.local');
const KEY = /^[A-Z][A-Z0-9_]*$/;

function quote(v) {
  return /^[A-Za-z0-9_./:@$+-]*$/.test(v) ? v : `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Sets KEY=value lines in .env.local (replacing existing ones, appending new ones). Returns the backup path. */
export async function setEnvValues(values) {
  for (const [k, v] of Object.entries(values)) {
    if (!KEY.test(k)) throw new Error(`Bad key ${k}`);
    if (/[\r\n]/.test(v)) throw new Error(`Bad value for ${k}`);
  }
  const file = ENV_FILE();
  let text = '';
  let mode = null;
  let backup = null;
  try {
    text = await readFile(file, 'utf8');
    mode = (await stat(file)).mode & 0o777;
    backup = `${file}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    await copyFile(file, backup);
  } catch {
    text = '';
  }
  const lines = text.split(/\r?\n/);
  const left = new Set(Object.keys(values));
  const out = lines.map((line) => {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    if (m && m[1] in values) {
      left.delete(m[1]);
      return `${m[1]}=${quote(values[m[1]])}`;
    }
    return line;
  });
  while (out.length && out[out.length - 1] === '') out.pop();
  for (const k of left) out.push(`${k}=${quote(values[k])}`);
  const tmp = `${file}.tmp-${process.pid}`;
  await writeFile(tmp, out.join('\n') + '\n', { mode: mode ?? 0o600 });
  if (mode !== null) await chmod(tmp, mode);
  await rename(tmp, file);
  return backup;
}

/** Keys that come from the .env files (so a restart re-reads them instead of keeping the old ones). */
export async function envFileKeys() {
  const keys = new Set();
  for (const name of ['.env', '.env.local', '.env.production', '.env.production.local']) {
    try {
      for (const line of (await readFile(path.join(/*turbopackIgnore: true*/ process.cwd(), name), 'utf8')).split(/\r?\n/)) {
        const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
        if (m) keys.add(m[1]);
      }
    } catch {
      // file doesn't exist
    }
  }
  return keys;
}

/** Running under pm2? (pm2 sets pm_id for the processes it manages.) */
export const underPm2 = () => process.env.pm_id !== undefined;

/**
 * Restarts this app with pm2 a moment from now (after the response has gone out).
 * The pm2 command runs detached so it survives this process being stopped.
 */
export async function restartSoon(delayMs = 1500) {
  if (!underPm2()) return false;
  const id = process.env.pm_id;
  const env = { ...process.env };
  for (const k of await envFileKeys()) delete env[k];
  // pm2 marks its children with these; the CLI must not think it's inside pm2
  for (const k of Object.keys(env)) if (/^(pm_|PM2_(?!HOME$))/i.test(k) || k === 'name' || k === 'NODE_APP_INSTANCE') delete env[k];
  const bin = process.env.PM2_BIN || 'pm2';
  setTimeout(() => {
    try {
      const child = spawn(/*turbopackIgnore: true*/ bin, ['restart', id], { detached: true, stdio: 'ignore', env });
      child.on('error', (e) => console.error('[restart] pm2 failed:', e.message));
      child.unref();
      console.log(`[restart] pm2 restart ${id} requested from the admin panel`);
    } catch (e) {
      console.error("[restart] couldn't run pm2:", e.message);
    }
  }, delayMs);
  return true;
}
