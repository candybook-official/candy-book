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
  return (
    <div className="footer-links">
      {links
        .filter((l) => (!l.creators || isCreator) && (!l.signedIn || authenticated))
        .map((l) => (
          <a key={l.href} href={at(l.href)}>
            {l.label}
          </a>
        ))}
    </div>
  );
}
