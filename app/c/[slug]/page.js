import AppHeader from '../../../components/AppHeader';
import SiteFooter from '../../../components/SiteFooter';
import CollectionView from '../../../components/CollectionView';
import { getBySlug } from '../../../lib/collections';
import { pageMeta } from '../../../lib/meta';

/** Link preview: the collection's own card (banner, cover, name, price, progress). */
export async function generateMetadata({ params }) {
  const { slug } = await params;
  const c = await getBySlug(slug).catch(() => null);
  if (!c || !['LIVE', 'ENDING', 'CLOSED', 'EXTERNAL'].includes(c.status)) return pageMeta({ title: 'Collection not found', path: `/c/${slug}`, noindex: true });
  if (c.status === 'EXTERNAL') {
    return pageMeta({
      title: c.name,
      description: c.description || `Buy, sell and make offers on ${c.name} NFTs on Candybook.`,
      path: `/c/${c.slug}`,
      image: `/og/c/${encodeURIComponent(c.slug)}`,
    });
  }
  const price = c.price_cents ? `$${(c.price_cents / 100).toFixed(2)}` : 'free';
  return pageMeta({
    title: c.name,
    description: c.description || `Mint ${c.name} on Candybook: ${price}, ${c.minted} of ${c.supply} minted.`,
    path: `/c/${c.slug}`,
    image: `/og/c/${encodeURIComponent(c.slug)}`,
  });
}

export default async function CollectionPage({ params }) {
  const { slug } = await params;
  return (
    <div className="app-page">
      <AppHeader />
      <main className="container">
        <CollectionView slug={slug} />
      </main>
      <SiteFooter />
    </div>
  );
}
