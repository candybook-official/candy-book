-- Trait offers: a collection offer only for NFTs with certain traits ({ "Background": ["Gold", "Pink"] }).
ALTER TABLE market_offers ADD COLUMN traits TEXT NULL;

-- Timed auctions. The NFT waits in the market wallet; each bid locks the bidder's $CANDYBOOK (+ fee) there.
-- When it ends the server sends the NFT to the highest bidder and pays the seller; outbid bids go back.
CREATE TABLE IF NOT EXISTS market_auctions (
  id CHAR(36) NOT NULL PRIMARY KEY,
  collection_id CHAR(36) NOT NULL,
  asset VARCHAR(64) NOT NULL,
  seller_user_id BIGINT UNSIGNED NOT NULL,
  seller_wallet VARCHAR(64) NOT NULL,
  name VARCHAR(64) NULL,
  image VARCHAR(500) NULL,
  start_cents INT NOT NULL,
  hours INT NOT NULL,
  status ENUM('PENDING', 'ACTIVE', 'SETTLING', 'SOLD', 'ENDED', 'CANCELLED', 'FAILED') NOT NULL DEFAULT 'PENDING',
  ends_at DATETIME NULL,
  winner_bid_id CHAR(36) NULL,
  settle_sig VARCHAR(100) NULL,
  settle_error VARCHAR(500) NULL,
  settle_info TEXT NULL,
  reserved_by CHAR(36) NULL,
  reserved_until DATETIME NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY idx_auctions_asset (asset, status),
  KEY idx_auctions_collection (collection_id, status, ends_at),
  KEY idx_auctions_status (status, ends_at),
  KEY idx_auctions_seller (seller_wallet, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS auction_bids (
  id CHAR(36) NOT NULL PRIMARY KEY,
  auction_id CHAR(36) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  wallet VARCHAR(64) NOT NULL,
  usd_cents INT NOT NULL,
  amount_raw DECIMAL(40, 0) NOT NULL,
  fee_bps INT NOT NULL,
  fee_raw DECIMAL(40, 0) NOT NULL,
  holder TINYINT(1) NOT NULL DEFAULT 0,
  status ENUM('PENDING', 'ACTIVE', 'WON', 'REFUNDING', 'REFUNDED', 'FAILED') NOT NULL DEFAULT 'PENDING',
  confirmed_at TIMESTAMP(3) NULL,
  refund_sig VARCHAR(100) NULL,
  reserved_until DATETIME NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY idx_bids_auction (auction_id, status, amount_raw),
  KEY idx_bids_wallet (wallet, status),
  KEY idx_bids_refund (status, updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Starting an auction, bidding and cancelling are transactions the user signs, booked like other trades.
-- (A finished auction is booked as a 'buy', so it counts in sales, volume and leaderboards.)
ALTER TABLE market_trades
  MODIFY COLUMN kind ENUM('list', 'delist', 'buy', 'offer', 'cancel_offer', 'accept', 'expire', 'auction', 'bid', 'cancel_auction') NOT NULL,
  ADD COLUMN auction_id CHAR(36) NULL,
  ADD COLUMN bid_id CHAR(36) NULL,
  ADD KEY idx_trades_auction (auction_id);
