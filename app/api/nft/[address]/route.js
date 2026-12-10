import { route } from '../../../../lib/api';
import { nftByAddress, NftError } from '../../../../lib/nfts';
import { isAddress } from '../../../../lib/collection-rules.mjs';

export const dynamic = 'force-dynamic';

/** One NFT: name, image, traits, owner, collection. */
export const GET = route(
  async ({ params }) => {
    if (!isAddress(params.address)) throw new NftError("That isn't an NFT address");
    return { nft: await nftByAddress(params.address) };
  },
  { auth: false, scope: 'nft', max: 180 }
);
