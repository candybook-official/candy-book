import { redirect } from 'next/navigation';

// The watchlist moved to the wallet page (next to "Your NFTs"). Old links and bookmarks land there.
export default function WatchlistPage() {
  redirect('/wallet?view=watchlist');
}
