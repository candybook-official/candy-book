import yauzl from 'yauzl';

/*
 * Reads a collection zip without unpacking it to disk:
 *
 *   images/0.png, images/1.png, ...      (any image format)
 *   metadata/0.json, metadata/1.json, ... (Metaplex JSON: name, description, attributes)
 *   collection.png                        (collection image, any image format)
 *   collection.json                       (optional)
 *   banner.png                            (optional: wide banner for the collection page)
 *   hidden.png                            (optional: placeholder art for a hidden mint)
 *
 * Numbering starts at 0 with no gaps. A single wrapping folder (from zipping a folder) is fine.
 */

export const IMAGE_TYPES = {
  png: 'image/png',
  apng: 'image/apng',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  pjpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  heic: 'image/heic',
  heif: 'image/heif',
  jxl: 'image/jxl',
};

export const imageMime = (ext) => IMAGE_TYPES[String(ext).toLowerCase()] ?? null;

const MAX_NAME_BYTES = 32;

function openFile(path) {
  return new Promise((resolve, reject) =>
    yauzl.open(path, { lazyEntries: true, autoClose: false, strictFileNames: false, decodeStrings: true }, (err, zf) =>
      err ? reject(err) : resolve(zf)
    )
  );
}

function listEntries(zf) {
  return new Promise((resolve, reject) => {
    const out = new Map();
    zf.on('entry', (e) => {
      if (!/\/$/.test(e.fileName)) out.set(e.fileName, e);
      zf.readEntry();
    });
    zf.once('end', () => resolve(out));
    zf.once('error', reject);
    zf.readEntry();
  });
}

function readEntry(zf, entry, maxBytes) {
  return new Promise((resolve, reject) => {
    if (maxBytes && entry.uncompressedSize > maxBytes) return reject(new Error(`${entry.fileName} is too large`));
    zf.openReadStream(entry, (err, stream) => {
      if (err) return reject(err);
      const chunks = [];
      stream.on('data', (c) => chunks.push(c));
      stream.once('end', () => resolve(Buffer.concat(chunks)));
      stream.once('error', reject);
    });
  });
}

const ignored = (name) => {
  const parts = name.split('/');
  return parts.includes('__MACOSX') || parts.some((p) => p.startsWith('.')) || /(^|\/)Thumbs\.db$/i.test(name);
};

/** Opens a zip. `read(name)` returns a file's bytes; names are relative to the wrapping folder, if any. */
export async function openZip(path) {
  const zf = await openFile(path);
  const raw = await listEntries(zf);
  const names = [...raw.keys()].filter((n) => !ignored(n));
  // Strip one wrapping folder when every file sits inside it.
  let prefix = '';
  const first = names[0]?.split('/')[0];
  if (first && names.length && names.every((n) => n.startsWith(first + '/')) && !['images', 'metadata'].includes(first)) {
    prefix = first + '/';
  }
  const entries = new Map();
  for (const n of names) entries.set(n.slice(prefix.length), raw.get(n));
  return {
    entries,
    read: (name, maxBytes) => {
      const e = entries.get(name);
      if (!e) throw new Error(`${name} is missing`);
      return readEntry(zf, e, maxBytes);
    },
    close: () => zf.close(),
  };
}

const nameBytes = (s) => Buffer.byteLength(s, 'utf8');

function cleanAttributes(attrs) {
  if (!Array.isArray(attrs)) return [];
  return attrs
    .filter((a) => a && typeof a === 'object' && a.trait_type != null && a.value != null)
    .slice(0, 50)
    .map((a) => ({ trait_type: String(a.trait_type).slice(0, 64), value: typeof a.value === 'number' ? a.value : String(a.value).slice(0, 64) }));
}

/**
 * Checks a collection zip. Returns { ok, errors[], supply, items[], collectionImage, collectionMeta, banner, hidden, totalBytes }.
 * Each item: { idx, name, imageEntry, imageMime, imageSize, metaEntry, metaSize, metadata, attributes }.
 */
export async function inspectCollectionZip(path) {
  const errors = [];
  const fail = (m) => {
    if (errors.length < 12) errors.push(m);
  };
  let zip;
  try {
    zip = await openZip(path);
  } catch {
    return { ok: false, errors: ["This isn't a valid zip file."] };
  }
  try {
    const images = new Map();
    const metas = new Map();
    let collectionImage = null;
    let collectionMetaEntry = null;
    let banner = null;
    let hidden = null;
    for (const [name, e] of zip.entries) {
      let m;
      if ((m = /^images\/(\d+)\.([a-z0-9]+)$/i.exec(name))) {
        const idx = Number(m[1]);
        const mime = imageMime(m[2]);
        if (!mime) fail(`${name}: ${m[2]} isn't an image format we recognise`);
        else if (images.has(idx)) fail(`images/: more than one image for number ${idx}`);
        else images.set(idx, { entry: name, mime, size: e.uncompressedSize });
      } else if ((m = /^metadata\/(\d+)\.json$/i.exec(name))) {
        metas.set(Number(m[1]), { entry: name, size: e.uncompressedSize });
      } else if ((m = /^collection\.([a-z0-9]+)$/i.exec(name))) {
        if (m[1].toLowerCase() === 'json') collectionMetaEntry = name;
        else if (imageMime(m[1])) collectionImage = { entry: name, mime: imageMime(m[1]), size: e.uncompressedSize };
      } else if ((m = /^(banner|hidden)\.([a-z0-9]+)$/i.exec(name))) {
        if (!imageMime(m[2])) fail(`${name} isn't an image format we recognise`);
        else if (m[1].toLowerCase() === 'banner') banner = { entry: name, mime: imageMime(m[2]), size: e.uncompressedSize };
        else hidden = { entry: name, mime: imageMime(m[2]), size: e.uncompressedSize };
      }
    }
    const supply = images.size;
    if (!supply) fail('No images found. Put them in an images/ folder named 0.png, 1.png, ...');
    if (!collectionImage) fail('collection.png (the collection image) is missing from the top of the zip');
    for (let i = 0; i < supply; i++) {
      if (!images.has(i)) fail(`images/${i} is missing (numbering must start at 0 with no gaps)`);
      if (!metas.has(i)) fail(`metadata/${i}.json is missing`);
    }
    for (const idx of metas.keys()) if (!images.has(idx)) fail(`metadata/${idx}.json has no matching image`);
    if (errors.length) return { ok: false, errors };

    const items = [];
    let totalBytes = collectionImage.size;
    for (let i = 0; i < supply; i++) {
      const img = images.get(i);
      const meta = metas.get(i);
      let json;
      try {
        json = JSON.parse((await zip.read(meta.entry, 1_000_000)).toString('utf8'));
      } catch {
        fail(`metadata/${i}.json isn't valid JSON`);
        continue;
      }
      const name = typeof json?.name === 'string' ? json.name.trim() : '';
      if (!name) fail(`metadata/${i}.json needs a "name"`);
      else if (nameBytes(name) > MAX_NAME_BYTES) fail(`metadata/${i}.json: the name "${name.slice(0, 40)}" is longer than ${MAX_NAME_BYTES} characters`);
      totalBytes += img.size + meta.size;
      items.push({
        idx: i,
        name,
        imageEntry: img.entry,
        imageMime: img.mime,
        imageSize: img.size,
        metaEntry: meta.entry,
        metaSize: meta.size,
        attributes: cleanAttributes(json?.attributes),
      });
    }
    let collectionMeta = null;
    if (collectionMetaEntry) {
      try {
        collectionMeta = JSON.parse((await zip.read(collectionMetaEntry, 1_000_000)).toString('utf8'));
      } catch {
        fail("collection.json isn't valid JSON");
      }
    }
    if (errors.length) return { ok: false, errors };
    return { ok: true, errors: [], supply, items, collectionImage, collectionMeta, banner, hidden, totalBytes };
  } finally {
    zip.close();
  }
}
