import { route } from '../../../../../../lib/api';
import { AiError } from '../../../../../../lib/ai/errors';
import { addItems, art, attach, buildZip, estimate, generate, metaEstimate, moveItem, planItems, rarity, removeItem, render, setItem, startMeta, upscale, upscaleEstimate } from '../../../../../../lib/ai/projects';

export const dynamic = 'force-dynamic';

/**
 * Body: { action, ... }
 *   estimate / generate { only? }   price / queue the AI runs still needed (or redo one)
 *   plan { size }                   variations / remix: make the list of NFTs
 *   render { size }                 traits: stack the NFTs
 *   add { files[] }                 freeform: add images
 *   item { idx, name?, description?, attributes?, prompt? } / remove { idx } / move { from, to }
 *   meta-estimate / meta { names, descriptions, traits, overwrite }   the AI writer fills in NFT metadata
 *   rarity                          how often each trait shows up
 *   upscale-estimate / upscale { factor? }   sharper, bigger NFTs before packing
 *   art { kind, source, ... }       cover, banner, hidden image
 *   zip                             build the download
 *   attach { collectionId }         put the zip on a new collection
 */
export const POST = route(
  async ({ request, user, params }) => {
    const b = (await request.json().catch(() => null)) ?? {};
    const id = params.id;
    switch (b.action) {
      case 'estimate':
        return { estimate: await estimate(user, id, b) };
      case 'generate':
        return generate(user, id, b);
      case 'plan':
        return { project: await planItems(user, id, b) };
      case 'render':
        return { project: await render(user, id, b) };
      case 'add':
        return { project: await addItems(user, id, b) };
      case 'item':
        return { project: await setItem(user, id, b.idx, b) };
      case 'remove':
        return { project: await removeItem(user, id, b.idx) };
      case 'move':
        return { project: await moveItem(user, id, b.from, b.to) };
      case 'art': {
        const r = await art(user, id, b);
        return r.quote ? r : { project: r };
      }
      case 'meta-estimate':
        return { estimate: await metaEstimate(user, id, b) };
      case 'meta':
        return { project: await startMeta(user, id, b) };
      case 'upscale-estimate':
        return { estimate: await upscaleEstimate(user, id, b) };
      case 'upscale':
        return upscale(user, id, b);
      case 'rarity':
        return { rarity: await rarity(user, id) };
      case 'zip':
        return { project: await buildZip(user, id) };
      case 'attach':
        return attach(user, id, b.collectionId);
      default:
        throw new AiError('Bad request');
    }
  },
  { scope: 'ai-edit', max: 600 }
);
