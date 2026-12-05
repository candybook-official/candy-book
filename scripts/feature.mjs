// Feature a collection on the explore page (until the admin panel exists).
//   npm run feature -- <slug>        feature it
//   npm run feature -- <slug> off    unfeature it
//   npm run feature -- list          show featured collections
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';

dotenv.config({ path: '.env.local' });

const [slug, mode] = process.argv.slice(2);
if (!slug) {
  console.log('Usage: npm run feature -- <slug> [off] | list');
  process.exit(1);
}
const conn = await mysql.createConnection({
  ...(process.env.DB_SOCKET ? { socketPath: process.env.DB_SOCKET } : { host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306) }),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
});
if (slug === 'list') {
  const [rows] = await conn.query('SELECT slug, name, status, featured_at FROM collections WHERE featured = 1 ORDER BY featured_at DESC');
  console.table(rows);
} else {
  const on = mode !== 'off';
  const [res] = await conn.query('UPDATE collections SET featured = ?, featured_at = IF(?, UTC_TIMESTAMP(), NULL) WHERE slug = ?', [on ? 1 : 0, on, slug]);
  console.log(res.affectedRows ? `${slug} ${on ? 'featured' : 'unfeatured'}` : `No collection with slug ${slug}`);
}
await conn.end();
