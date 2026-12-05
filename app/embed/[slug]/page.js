import { pageMeta } from '../../../lib/meta';
import EmbedCard from '../../../components/EmbedCard';

export const metadata = pageMeta({ title: 'Mint', path: '/', noindex: true });

export default async function EmbedPage({ params }) {
  const { slug } = await params;
  return (
    <main className="embed-page">
      <EmbedCard slug={slug} />
    </main>
  );
}
