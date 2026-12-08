import { route } from '../../../../lib/api';
import { PREVIEW_COOKIE, isPreviewing, siteMode } from '../../../../lib/site-mode';
import { AiError } from '../../../../lib/ai/errors';
import { saveUpload } from '../../../../lib/ai';

export const dynamic = 'force-dynamic';

// Not behind proxy.js (like the other uploads), so the coming-soon gate is checked here.
const MAX = 25 * 1024 * 1024;

/** PUT body = an image (reference, style training or freeform NFT). Returns { file, url }. */
export const PUT = route(
  async ({ request, user }) => {
    const mode = await siteMode();
    if (mode.soon && !isPreviewing(mode.token, request.cookies.get(PREVIEW_COOKIE)?.value)) throw new AiError('Coming soon');
    if (Number(request.headers.get('content-length') || 0) > MAX) throw new AiError('Images up to 25 MB');
    const buf = Buffer.from(await request.arrayBuffer());
    if (!buf.length) throw new AiError('Empty file');
    if (buf.length > MAX) throw new AiError('Images up to 25 MB');
    return saveUpload(user, buf);
  },
  { scope: 'ai-upload', max: 200 }
);
