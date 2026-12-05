// Applies migrations/*.sql in order, once each. Usage: npm run migrate
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';

dotenv.config({ path: '.env.local' });

const dir = path.resolve('migrations');

const conn = await mysql.createConnection({
  // A local socket avoids MySQL 8's TLS / RSA key requirement on plain TCP.
  ...(process.env.DB_SOCKET
    ? { socketPath: process.env.DB_SOCKET }
    : { host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306) }),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  multipleStatements: true,
});

await conn.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
  name VARCHAR(255) NOT NULL PRIMARY KEY,
  applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
)`);

const [done] = await conn.query('SELECT name FROM schema_migrations');
const applied = new Set(done.map((r) => r.name));
const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();

let count = 0;
for (const file of files) {
  if (applied.has(file)) continue;
  const sql = await readFile(path.join(dir, file), 'utf8');
  process.stdout.write(`Applying ${file}... `);
  await conn.query(sql);
  await conn.query('INSERT INTO schema_migrations (name) VALUES (?)', [file]);
  console.log('done');
  count++;
}

console.log(count ? `${count} migration(s) applied.` : 'Database is up to date.');
await conn.end();
