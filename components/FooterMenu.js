'use client';

import { useMe } from './client';

/**
 * The footer's menu links. Dashboard (`creators: true`) only shows for creators: anyone who has started or
 * launched a collection. Wallet (`signedIn: true`) only shows once signed in. `base` makes the links
 * absolute, for pages on another host such as the DAO.
 */
export default function FooterMenu({ links, base = '' }) {
  const { isCreator, authenticated } = useMe();
  const at = (href) => (base && href.startsWith('/') ? `${base}${href}` : href);
  const shown = links.filter((l) => (!l.creators || isCreator) && (!l.signedIn || authenticated));
  // Phones show the menu as two columns side by side, split evenly.
  return (
    <div className="footer-links" style={{ '--half': Math.ceil(shown.length / 2) }}>
      {shown.map((l) => (
        <a key={l.href} href={at(l.href)}>
          {l.label}
        </a>
      ))}
    </div>
  );
}
