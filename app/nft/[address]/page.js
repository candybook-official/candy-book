import AppHeader from '../../../components/AppHeader';
import SiteFooter from '../../../components/SiteFooter';
import NftView from '../../../components/NftView';
import { nftByAddress } from '../../../lib/nfts';
import { pageMeta } from '../../../lib/meta';

/** Link preview: the NFT's own art and name (falls back to the Candybook card if it can't be read quickly). */
export async function generateMetadata({ params }) {
  const { address } = await params;
  const nft = await Promise.race([nftByAddress(address).catch(() => null), new Promise((r) => setTimeout(() => r(null), 3000))]);
  if (!nft) return pageMeta({ title: 'NFT', path: `/nft/${address}` });
  return pageMeta({
    title: nft.name || 'NFT',
    description: nft.collectionName ? `${nft.name} from ${nft.collectionName}, on Candybook.` : `${nft.name} on Candybook.`,
    path: `/nft/${address}`,
    image: nft.image || undefined,
  });
}

export default async function NftPage({ params }) {
  const { address } = await params;
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container">
        <NftView address={address} />
      </main>
      <SiteFooter />
    </div>
  );
}
