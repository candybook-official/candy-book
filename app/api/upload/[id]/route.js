import { readFile } from 'node:fs/promises';
import { route } from '../../../../lib/api';
import { PREVIEW_COOKIE, isPreviewing, siteMode } from '../../../../lib/site-mode';
import { query } from '../../../../lib/db';
import { CollectionError, getOwnedCollection, ownerViewFull, PRE_PAY, getCollection } from '../../../../lib/collections';
import { removeUpload, saveRequestBody, UploadError } from '../../../../lib/uploads';
import { bunnyPut } from '../../../../lib/bunny';
import { imageMime } from '../../../../lib/zip.mjs';

export const dynamic = 'force-dynamic';
export const maxDuration = 3600;

// Not behind proxy.js (it would buffer the body), so the coming-soon gate is checked here.
const MAX_ZIP = Number(process.env.UPLOAD_MAX_BYTES || 10 * 1024 ** 3);
const MAX_BANNER = 15 * 1024 * 1024;

/**
 * PUT /api/upload/:id?kind=zip    body = the collection zip (streamed to disk, checked in the background)
 * PUT /api/upload/:id?kind=banner body = a new banner image (?ext=png), any time after creating
 * PUT /api/upload/:id?kind=cover  body = a new cover image (?ext=webp), any time after creating (shown on the site)
 */
export const PUT = route(
  async ({ request, user, params }) => {
    const mode = await siteMode();
    if (mode.soon && !isPreviewing(mode.token, request.cookies.get(PREVIEW_COOKIE)?.value)) throw new CollectionError('Coming soon');
    const c = await getOwnedCollection(user, params.id);
    const url = new URL(request.url);
    const kind = url.searchParams.get('kind');

    if (kind === 'zip') {
      if (!PRE_PAY.includes(c.status)) throw new CollectionError("The zip can't be changed after the launch is paid");
      if (c.status === 'CHECKING') throw new CollectionError('Still checking your last upload. Wait a moment.');
      const saved = await saveRequestBody(request, `${c.id}.zip`, MAX_ZIP);
      await query(
        "UPDATE collections SET status = 'CHECKING', status_message = NULL, zip_path = ?, zip_bytes = ?, supply = 0, quote = NULL, attempts = 0, retry_at = NULL WHERE id = ?",
        [saved.path, saved.bytes, c.id]
      );
      return { collection: await ownerViewFull(await getCollection(c.id)) };
    }

    if (kind === 'cover') {
      const ext = (url.searchParams.get('ext') || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const mime = imageMime(ext);
      if (!mime) throw new UploadError('The cover must be an image');
      const saved = await saveRequestBody(request, `${c.id}-cover.${ext}`, MAX_BANNER);
      try {
        const cdn = await bunnyPut(`c/${c.id}/cover-${Date.now()}.${ext}`, await readFile(saved.path), mime);
        await query('UPDATE collections SET image_url = ? WHERE id = ?', [cdn, c.id]);
      } finally {
        await removeUpload(saved.path);
      }
      return { collection: await ownerViewFull(await getCollection(c.id)) };
    }

    if (kind === 'banner') {
      const ext = (url.searchParams.get('ext') || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const mime = imageMime(ext);
      if (!mime) throw new UploadError('The banner must be an image');
      const saved = await saveRequestBody(request, `${c.id}-banner.${ext}`, MAX_BANNER);
      try {
        const cdn = await bunnyPut(`c/${c.id}/banner-${Date.now()}.${ext}`, await readFile(saved.path), mime);
        await query('UPDATE collections SET banner_url = ? WHERE id = ?', [cdn, c.id]);
      } finally {
        await removeUpload(saved.path);
      }
      return { collection: await ownerViewFull(await getCollection(c.id)) };
    }
    throw new UploadError('Bad request');
  },
  { scope: 'upload', max: 20 }
);
