-- Phase 3: bonding-curve pricing and the Candybook pool.
-- Curve price of the n-th NFT in circulation = start × (1 + step × n) (linear). Half of every curve
-- purchase goes into the pool (the POOL wallet), the other half to the creator. Holders can sell an
-- NFT back to the pool, and anyone can buy the pool's NFTs, at any time.

ALTER TABLE collections
  ADD COLUMN pricing ENUM('fixed', 'curve') NOT NULL DEFAULT 'fixed',
  ADD COLUMN curve_start_cents INT NULL,
  ADD COLUMN curve_step_bps INT NULL;

-- Tokens a curve mint puts in the pool (written to pool_steps when the mint confirms).
ALTER TABLE mints
  ADD COLUMN pool_raw DECIMAL(40, 0) NOT NULL DEFAULT 0;

-- The pool's money, one row per NFT in circulation that was paid for on the curve: the exact tokens
-- the pool got for it. Selling to the pool pays out (and removes) one row, so the pool can always pay.
CREATE TABLE IF NOT EXISTS pool_steps (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  collection_id CHAR(36) NOT NULL,
  pool_raw DECIMAL(40, 0) NOT NULL,
  source ENUM('mint', 'buy') NOT NULL,
  source_id CHAR(36) NOT NULL,
  reserved_by CHAR(36) NULL,
  reserved_until DATETIME NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_pool_steps (collection_id, id),
  UNIQUE KEY uq_pool_steps_source (source, source_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- NFTs the pool holds (sold to it), for sale at the curve price.
CREATE TABLE IF NOT EXISTS pool_items (
  collection_id CHAR(36) NOT NULL,
  asset VARCHAR(64) NOT NULL,
  name VARCHAR(64) NULL,
  image VARCHAR(500) NULL,
  reserved_by CHAR(36) NULL,
  reserved_until DATETIME NULL,
  acquired_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (collection_id, asset),
  KEY idx_pool_items (collection_id, acquired_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Every sell-to-pool and buy-from-pool.
CREATE TABLE IF NOT EXISTS pool_trades (
  id CHAR(36) NOT NULL PRIMARY KEY,
  collection_id CHAR(36) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  wallet VARCHAR(64) NOT NULL,
  kind ENUM('sell', 'buy') NOT NULL,
  asset VARCHAR(64) NOT NULL,
  status ENUM('PENDING', 'CONFIRMED', 'FAILED') NOT NULL DEFAULT 'PENDING',
  usd_cents INT NOT NULL,
  price_raw DECIMAL(40, 0) NOT NULL,
  pool_raw DECIMAL(40, 0) NOT NULL,
  fee_bps INT NOT NULL,
  fee_raw DECIMAL(40, 0) NOT NULL,
  fee_treasury_raw DECIMAL(40, 0) NOT NULL,
  fee_burn_raw DECIMAL(40, 0) NOT NULL,
  holder TINYINT(1) NOT NULL DEFAULT 0,
  step_id BIGINT UNSIGNED NULL,
  message_hash CHAR(64) NOT NULL,
  signature VARCHAR(100) NULL,
  error VARCHAR(1000) NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  confirmed_at TIMESTAMP NULL,
  KEY idx_pool_trades (collection_id, status, confirmed_at),
  KEY idx_pool_trades_wallet (wallet)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
