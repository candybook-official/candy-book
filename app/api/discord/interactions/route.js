import { after } from 'next/server';
import { handleInteraction, verifyInteraction } from '../../../../lib/discord';

export const dynamic = 'force-dynamic';

/**
 * Discord's Interactions endpoint (set it in the Discord developer portal): slash commands and the Verify
 * button arrive here, signed by Discord. Answers within Discord's 3 seconds; slower work runs afterwards.
 */
export async function POST(request) {
  const raw = await request.text();
  if (!verifyInteraction(raw, request.headers.get('x-signature-ed25519'), request.headers.get('x-signature-timestamp'))) {
    return new Response('Bad signature', { status: 401 });
  }
  let i;
  try {
    i = JSON.parse(raw);
  } catch {
    return new Response('Bad request', { status: 400 });
  }
  try {
    const { body, after: job } = await handleInteraction(i);
    if (job) after(job);
    return Response.json(body);
  } catch (e) {
    console.error('[discord] interaction', e?.message ?? e);
    return Response.json({ type: 4, data: { content: 'Something went wrong on our side. Try again in a moment.', flags: 64 } });
  }
}
