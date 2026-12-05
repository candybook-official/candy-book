-- Phase 2: fixed-price launches (Metaplex Core Candy Machine), mints and analytics.

CREATE TABLE IF NOT EXISTS collections (
  id CHAR(36) NOT NULL PRIMARY KEY,
  slug VARCHAR(80) NOT NULL,
  creator_user_id BIGINT UNSIGNED NOT NULL,
  creator_wallet VARCHAR(64) NOT NULL,
  -- details from the create form
  name VARCHAR(32) NOT NULL,
  symbol VARCHAR(10) NOT NULL DEFAULT '',
  description TEXT NULL,
  website VARCHAR(200) NULL,
  x_url VARCHAR(200) NULL,
  royalty_bps INT NOT NULL DEFAULT 500,
  price_cents INT NOT NULL DEFAULT 0,
  per_wallet_limit INT NULL,
  start_at DATETIME NOT NULL,
  end_at DATETIME NOT NULL,
  allowlist_end_at DATETIME NULL,
  image_url VARCHAR(300) NULL,
  banner_url VARCHAR(300) NULL,
  -- lifecycle: DRAFT -> CHECKING -> READY | INVALID -> PAID -> UPLOADING -> DEPLOYING -> LIVE -> ENDING -> CLOSED
  status VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
  status_message VARCHAR(500) NULL,
  progress INT NOT NULL DEFAULT 0,
  progress_total INT NOT NULL DEFAULT 0,
  attempts INT NOT NULL DEFAULT 0,
  retry_at DATETIME NULL,
  -- the uploaded zip
  zip_path VARCHAR(300) NULL,
  zip_bytes BIGINT NULL,
  supply INT NOT NULL DEFAULT 0,
  name_length INT NULL,
  cover_entry VARCHAR(300) NULL,
  cover_mime VARCHAR(40) NULL,
  cover_size BIGINT NULL,
  -- what the creator paid (SOL deposit covers Arweave, rent and network fees; leftovers refunded at close)
  quote JSON NULL,
  deposit_lamports DECIMAL(40, 0) NULL,
  spent_lamports DECIMAL(40, 0) NOT NULL DEFAULT 0,
  launch_fee_raw DECIMAL(40, 0) NULL,
  paid_signature VARCHAR(100) NULL,
  paid_at DATETIME NULL,
  -- on-chain
  collection_uri VARCHAR(200) NULL,
  collection_address VARCHAR(64) NULL,
  candy_machine VARCHAR(64) NULL,
  candy_guard VARCHAR(64) NULL,
  lines_loaded INT NOT NULL DEFAULT 0,
  minted INT NOT NULL DEFAULT 0,
  live_at DATETIME NULL,
  ended_reason VARCHAR(16) NULL,
  closed_at DATETIME NULL,
  refund_lamports DECIMAL(40, 0) NULL,
  refund_signature VARCHAR(100) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_collections_slug (slug),
  KEY idx_collections_creator (creator_user_id),
  KEY idx_collections_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One row per item in the zip (images/N.ext + metadata/N.json).
CREATE TABLE IF NOT EXISTS collection_items (
  collection_id CHAR(36) NOT NULL,
  idx INT NOT NULL,
  name VARCHAR(32) NOT NULL,
  image_entry VARCHAR(300) NOT NULL,
  image_mime VARCHAR(40) NOT NULL,
  image_size BIGINT NOT NULL,
  meta_entry VARCHAR(300) NOT NULL,
  meta_size INT NOT NULL,
  attributes JSON NULL,
  image_cdn VARCHAR(300) NULL,
  image_id VARCHAR(64) NULL,
  meta_id VARCHAR(64) NULL,
  PRIMARY KEY (collection_id, idx)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS collection_allowlist (
  collection_id CHAR(36) NOT NULL,
  wallet VARCHAR(64) NOT NULL,
  PRIMARY KEY (collection_id, wallet)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The creator's launch payment (SOL deposit + launch fee in tokens), one row per attempt.
CREATE TABLE IF NOT EXISTS launch_payments (
  id CHAR(36) NOT NULL PRIMARY KEY,
  collection_id CHAR(36) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  wallet VARCHAR(64) NOT NULL,
  status ENUM('PENDING', 'CONFIRMED', 'FAILED') NOT NULL DEFAULT 'PENDING',
  deposit_lamports DECIMAL(40, 0) NOT NULL,
  fee_raw DECIMAL(40, 0) NOT NULL,
  fee_treasury_raw DECIMAL(40, 0) NOT NULL,
  fee_burn_raw DECIMAL(40, 0) NOT NULL,
  message_hash CHAR(64) NOT NULL,
  signature VARCHAR(100) NULL,
  error VARCHAR(1000) NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  confirmed_at TIMESTAMP NULL,
  KEY idx_launch_payments_collection (collection_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Every mint attempt. CONFIRMED rows feed the collection analytics.
CREATE TABLE IF NOT EXISTS mints (
  id CHAR(36) NOT NULL PRIMARY KEY,
  collection_id CHAR(36) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  wallet VARCHAR(64) NOT NULL,
  status ENUM('PENDING', 'CONFIRMED', 'FAILED') NOT NULL DEFAULT 'PENDING',
  asset VARCHAR(64) NOT NULL,
  usd_cents INT NOT NULL,
  price_raw DECIMAL(40, 0) NOT NULL,
  fee_bps INT NOT NULL,
  fee_raw DECIMAL(40, 0) NOT NULL,
  fee_treasury_raw DECIMAL(40, 0) NOT NULL,
  fee_burn_raw DECIMAL(40, 0) NOT NULL,
  holder TINYINT(1) NOT NULL DEFAULT 0,
  message_hash CHAR(64) NOT NULL,
  signature VARCHAR(100) NULL,
  error VARCHAR(1000) NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  confirmed_at TIMESTAMP NULL,
  KEY idx_mints_collection (collection_id, status, confirmed_at),
  KEY idx_mints_wallet (wallet, collection_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
