import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

// Collection zips are kept on the server's disk until the collection is live, then deleted.
export const uploadDir = () => path.resolve(/*turbopackIgnore: true*/ process.env.UPLOAD_DIR || 'storage/uploads');

export class UploadError extends Error {}

/** Streams a request body to `name` in the upload folder (never buffered in memory). Returns { path, bytes }. */
export async function saveRequestBody(request, name, maxBytes) {
  if (!request.body) throw new UploadError('No file received');
  const dir = uploadDir();
  await mkdir(dir, { recursive: true });
  const final = path.join(/*turbopackIgnore: true*/ dir, name);
  const temp = `${final}.part`;
  let bytes = 0;
  const counter = new Transform({
    transform(chunk, _enc, cb) {
      bytes += chunk.length;
      if (bytes > maxBytes) cb(new UploadError('File too large'));
      else cb(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(request.body), counter, createWriteStream(temp));
  } catch (e) {
    await rm(temp, { force: true });
    if (e instanceof UploadError) throw e;
    throw new UploadError('The upload was interrupted. Try again.');
  }
  if (!bytes) {
    await rm(temp, { force: true });
    throw new UploadError('The file is empty');
  }
  await rename(temp, final);
  return { path: final, bytes: (await stat(final)).size };
}

export async function removeUpload(p) {
  if (p) await rm(p, { force: true }).catch(() => undefined);
}
