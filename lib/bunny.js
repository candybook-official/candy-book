// Bunny CDN storage: collection images, banners and previews. Files are served from BUNNY_CDN_URL.

function cfg() {
  const zone = process.env.BUNNY_STORAGE_ZONE;
  const host = process.env.BUNNY_STORAGE_HOST || 'storage.bunnycdn.com';
  const key = process.env.BUNNY_STORAGE_KEY;
  const cdn = (process.env.BUNNY_CDN_URL || '').replace(/\/+$/, '');
  if (!zone || !key || !cdn) throw new Error('BUNNY_STORAGE_ZONE, BUNNY_STORAGE_KEY and BUNNY_CDN_URL must be set');
  return { zone, host, key, cdn };
}

const clean = (path) => path.replace(/^\/+/, '');

/** Uploads a file and returns its public CDN URL. Retries a few times on network errors. */
export async function bunnyPut(path, body, contentType = 'application/octet-stream') {
  const { zone, host, key, cdn } = cfg();
  let last;
  for (let i = 0; i < 4; i++) {
    try {
      const res = await fetch(`https://${host}/${zone}/${clean(path)}`, {
        method: 'PUT',
        headers: { AccessKey: key, 'Content-Type': contentType },
        body,
        signal: AbortSignal.timeout(120_000),
      });
      if (res.status === 201 || res.ok) return `${cdn}/${clean(path)}`;
      last = new Error(`Bunny upload failed (${res.status})`);
      if (res.status === 401) break;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
  }
  throw last;
}

/** Deletes a file or a whole folder (path ending in /). Never throws. */
export async function bunnyDelete(path) {
  try {
    const { zone, host, key } = cfg();
    await fetch(`https://${host}/${zone}/${clean(path)}`, { method: 'DELETE', headers: { AccessKey: key }, signal: AbortSignal.timeout(30_000) });
  } catch {
    // best effort
  }
}
