import ComingSoon from '../../components/ComingSoon';

// What everyone sees at / while the site is in coming-soon mode (proxy.js serves it there).
export const dynamic = 'force-dynamic';

export default function ComingSoonPage() {
  return <ComingSoon />;
}
