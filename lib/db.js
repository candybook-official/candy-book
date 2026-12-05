import mysql from 'mysql2/promise';

let pool = null;

export function getPool() {
  if (!process.env.DB_NAME) return null;
  if (!pool) {
    pool = mysql.createPool({
      // A local socket avoids MySQL 8's TLS / RSA key requirement on plain TCP.
      ...(process.env.DB_SOCKET
        ? { socketPath: process.env.DB_SOCKET }
        : { host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306) }),
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      waitForConnections: true,
      connectionLimit: 10,
      charset: 'utf8mb4',
      // Everything in UTC: JS Dates <-> DATETIME columns, and NOW() / TIMESTAMP columns per session.
      timezone: 'Z',
    });
    pool.pool.on('connection', (conn) => conn.query("SET time_zone = '+00:00'"));
  }
  return pool;
}

export async function query(sql, params = []) {
  const p = getPool();
  if (!p) throw new Error('Database is not configured');
  const [rows] = await p.execute(sql, params);
  return rows;
}
