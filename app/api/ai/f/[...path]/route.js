import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { MIME, absPath, checkFileLink } from '../../../../../lib/ai/files';

export const dynamic = 'force-dynamic';

/** A private generated file, through a signed link the owner got from the API (expires after a few hours). */
export async function GET(request, ctx) {
  const { path: parts } = await ctx.params;
  const rel = (parts ?? []).map((p) => decodeURIComponent(p)).join('/');
  const sp = new URL(request.url).searchParams;
  if (!checkFileLink(rel, sp.get('e'), sp.get('s'))) return new Response('Link expired', { status: 403 });
  let p;
  let size;
  try {
    p = absPath(rel);
    size = (await stat(p)).size;
  } catch {
    return new Response('Not found', { status: 404 });
  }
  const ext = rel.split('.').pop().toLowerCase();
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': String(size),
    'Cache-Control': 'private, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  };
  const dl = sp.get('dl');
  if (dl) headers['Content-Disposition'] = `attachment; filename="${dl.replace(/[^a-z0-9 ._-]/gi, '').slice(0, 80) || 'download'}"`;
  return new Response(Readable.toWeb(createReadStream(p)), { headers });
}
