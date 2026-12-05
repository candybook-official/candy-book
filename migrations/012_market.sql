-- Phase 4: the Candybook marketplace and verified collections.
-- Listed NFTs and offer money are held by the MARKET wallet until a sale, a cancel or an accept.
-- Listing prices are in USD (paid in $CANDYBOOK at the live price); offers lock a token amount.
-- Every sale pays the collection's royalty to its payout wallets.

ALTER TABLE collections
  ADD COLUMN verified TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN verified_at DATETIME NULL,
  ADD COLUMN verify_code VARCHAR(32) NULL,
  ADD COLUMN verify_code_at DATETIME NULL,
  ADD COLUMN verify_tweet_url VARCHAR(255) NULL;

CREATE TABLE IF NOT EXISTS market_listings (
  id CHAR(36) NOT NULL PRIMARY KEY,
  collection_id CHAR(36) NOT NULL,
  asset VARCHAR(64) NOT NULL,
  seller_user_id BIGINT UNSIGNED NOT NULL,
  seller_wallet VARCHAR(64) NOT NULL,
  usd_cents INT NOT NULL,
  name VARCHAR(64) NULL,
  image VARCHAR(500) NULL,
  status ENUM('PENDING', 'ACTIVE', 'SOLD', 'CANCELLED', 'FAILED') NOT NULL DEFAULT 'PENDING',
  reserved_by CHAR(36) NULL,
  reserved_until DATETIME NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY idx_listings_collection (collection_id, status, usd_cents),
  KEY idx_listings_asset (asset, status),
  KEY idx_listings_seller (seller_wallet, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- asset NULL = a collection offer (any holder can accept it with any NFT from the collection).
CREATE TABLE IF NOT EXISTS market_offers (
  id CHAR(36) NOT NULL PRIMARY KEY,
  collection_id CHAR(36) NOT NULL,
  asset VARCHAR(64) NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  wallet VARCHAR(64) NOT NULL,
  usd_cents INT NOT NULL,
  amount_raw DECIMAL(40, 0) NOT NULL,
  fee_bps INT NOT NULL,
  fee_raw DECIMAL(40, 0) NOT NULL,
  holder TINYINT(1) NOT NULL DEFAULT 0,
  status ENUM('PENDING', 'ACTIVE', 'ACCEPTED', 'CANCELLED', 'FAILED') NOT NULL DEFAULT 'PENDING',
  reserved_by CHAR(36) NULL,
  reserved_until DATETIME NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY idx_offers_collection (collection_id, status, amount_raw),
  KEY idx_offers_asset (asset, status, amount_raw),
  KEY idx_offers_wallet (wallet, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Every marketplace transaction, prepared then confirmed.
CREATE TABLE IF NOT EXISTS market_trades (
  id CHAR(36) NOT NULL PRIMARY KEY,
  kind ENUM('list', 'delist', 'buy', 'offer', 'cancel_offer', 'accept') NOT NULL,
  collection_id CHAR(36) NOT NULL,
  listing_id CHAR(36) NULL,
  offer_id CHAR(36) NULL,
  asset VARCHAR(64) NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  wallet VARCHAR(64) NOT NULL,
  counterparty VARCHAR(64) NULL,
  status ENUM('PENDING', 'CONFIRMED', 'FAILED') NOT NULL DEFAULT 'PENDING',
  usd_cents INT NOT NULL DEFAULT 0,
  price_raw DECIMAL(40, 0) NOT NULL DEFAULT 0,
  royalty_raw DECIMAL(40, 0) NOT NULL DEFAULT 0,
  fee_bps INT NOT NULL DEFAULT 0,
  fee_raw DECIMAL(40, 0) NOT NULL DEFAULT 0,
  fee_treasury_raw DECIMAL(40, 0) NOT NULL DEFAULT 0,
  fee_burn_raw DECIMAL(40, 0) NOT NULL DEFAULT 0,
  holder TINYINT(1) NOT NULL DEFAULT 0,
  message_hash CHAR(64) NOT NULL,
  signature VARCHAR(100) NULL,
  error VARCHAR(1000) NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  confirmed_at DATETIME NULL,
  KEY idx_trades_collection (collection_id, kind, status, confirmed_at),
  KEY idx_trades_asset (asset, status),
  KEY idx_trades_wallet (wallet, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
