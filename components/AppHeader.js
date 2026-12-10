import Link from 'next/link';
import Mark from './Mark';
import ThemeToggle from './ThemeToggle';
import AuthButton from './AuthButton';
import NavLinks from './NavLinks';
import MobileMenu from './MobileMenu';
import SearchButton from './SearchButton';
import CandySky from './CandySky';
import SearchModal from './SearchModal';
import WalletBalance from './WalletBalance';
import NotificationBell from './NotificationBell';

export default function AppHeader() {
  return (
    <>
      {/* the candy sky behind every page: parallax layers that keep drifting in as you scroll */}
      <CandySky />
      <header className="topbar app">
        <Link href="/" className="brand" aria-label="Candybook home">
          <Mark width={56} title="Candybook" />
          <span className="wordmark small">
            candy<span className="accent">book</span>
          </span>
        </Link>
        <NavLinks />
        <div className="actions">
          <span className="desktop-only">
            <SearchButton />
          </span>
          <span className="desktop-only">
            <WalletBalance />
          </span>
          <span className="desktop-only">
            <AuthButton />
          </span>
          <span className="phone-only">
            <WalletBalance mobile />
          </span>
          <NotificationBell />
          <ThemeToggle floating />
          <MobileMenu />
        </div>
      </header>
      <SearchModal />
    </>
  );
}
