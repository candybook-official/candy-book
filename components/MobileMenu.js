'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import NavLinks from './NavLinks';
import { MenuProfile, MenuSignOut } from './MenuAccount';
import SearchButton from './SearchButton';

/** Phones and tablets: a menu button (right of the theme button) that opens the menu: your profile on top,
 * the pages and search, then sign out at the bottom. The DAO passes its own pages (`nav`) and a link home (`extra`). */
export default function MobileMenu({ nav = null, search = true, extra = null, base = '' }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const path = usePathname();

  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => box.current && !box.current.contains(e.target) && setOpen(false);
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  return (
    <div className="mobile-menu" ref={box}>
      <button type="button" className={`menu-btn${open ? ' open' : ''}`} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="mobile-menu-panel" aria-label={open ? 'Close menu' : 'Open menu'}>
        <span />
        <span />
        <span />
      </button>
      {open && (
        <div id="mobile-menu-panel" className="menu-panel">
          <MenuProfile base={base} />
          <div className="menu-nav">
            {nav ?? <NavLinks vertical />}
            {/* search sits at the right end of the last menu row */}
            {search && <SearchButton onOpen={() => setOpen(false)} />}
          </div>
          {extra}
          <MenuSignOut />
        </div>
      )}
    </div>
  );
}
