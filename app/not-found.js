import ErrorScreen from '../components/ErrorScreen';
import { pageMeta } from '../lib/meta';

export const metadata = pageMeta({ title: 'Page not found', noindex: true });

/** Every page that doesn't exist (and every notFound() in the app). */
export default function NotFound() {
  return <ErrorScreen code="404" title="This candy got eaten" text="The page you're looking for isn't here. It may have moved, or the link has a typo." />;
}
