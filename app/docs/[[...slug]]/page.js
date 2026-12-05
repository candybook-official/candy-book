import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { pageMeta } from '../../../lib/meta';
import { findDoc } from '../../../components/docs/pages';
import DocsShell from '../../../components/docs/DocsShell';

// The docs: served at /docs here, and at the root of docs.candybook.fun (see proxy.js).

async function linkBase() {
  const host = (await headers()).get('host') || '';
  return host.startsWith('docs.') || (process.env.NEXT_PUBLIC_DOCS_URL && host === new URL(process.env.NEXT_PUBLIC_DOCS_URL).host) ? '' : '/docs';
}

export async function generateMetadata({ params }) {
  const { slug = [] } = await params;
  const doc = findDoc(slug.join('/'));
  if (!doc) notFound();
  // The docs' own address is the docs host when there is one.
  const docsUrl = (process.env.NEXT_PUBLIC_DOCS_URL || '').replace(/\/$/, '');
  const path = docsUrl ? `${docsUrl}/${doc.slug}` : `/docs${doc.slug ? `/${doc.slug}` : ''}`;
  return pageMeta({ title: `${doc.title} · Docs`, description: doc.description, path });
}

export default async function DocPage({ params }) {
  const { slug = [] } = await params;
  const doc = findDoc(slug.join('/'));
  if (!doc) notFound();
  const base = await linkBase();
  const L = (p = '') => `${base}${p ? `/${p}` : ''}` || '/';
  const site = (process.env.NEXT_PUBLIC_SITE_URL || '').replace(/\/$/, '');
  const Body = doc.Body;
  return (
    <DocsShell current={doc.slug} L={L} site={site}>
      <article className="doc">
        <p className="doc-group">{doc.group}</p>
        <h1 className="page-title">{doc.title}</h1>
        <Body L={L} site={site} />
      </article>
    </DocsShell>
  );
}
