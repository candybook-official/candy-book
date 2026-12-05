-- Public API: keys, plans (free / builder / pro, bought for 30 days in $CANDYBOOK), daily usage, bans.

-- One row per account that bought a plan. No row (or plan_until in the past) = free.
CREATE TABLE IF NOT EXISTS api_accounts (
  user_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  plan VARCHAR(16) NOT NULL DEFAULT 'free',
  plan_until DATETIME NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Keys are shown once; only their sha256 is kept. prefix is the visible start ("cb_live_ab12…").
-- strikes / blocked_until / banned_at: the auto-ban ladder (15 minutes, then 24 hours, then banned).
CREATE TABLE IF NOT EXISTS api_keys (
  id CHAR(36) NOT NULL PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(60) NOT NULL,
  prefix VARCHAR(24) NOT NULL,
  key_hash CHAR(64) NOT NULL,
  strikes INT NOT NULL DEFAULT 0,
  last_strike_at DATETIME NULL,
  blocked_until DATETIME NULL,
  banned_at DATETIME NULL,
  ban_reason VARCHAR(300) NULL,
  last_used_at DATETIME NULL,
  revoked_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_api_keys_hash (key_hash),
  KEY idx_api_keys_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Requests per key per day (written by the server every few seconds).
CREATE TABLE IF NOT EXISTS api_usage (
  key_id CHAR(36) NOT NULL,
  day DATE NOT NULL,
  requests INT NOT NULL DEFAULT 0,
  limited INT NOT NULL DEFAULT 0,
  PRIMARY KEY (key_id, day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Addresses that hammered the API (without a valid key, or across keys). Same ladder as keys.
CREATE TABLE IF NOT EXISTS api_ip_bans (
  ip VARCHAR(64) NOT NULL PRIMARY KEY,
  strikes INT NOT NULL DEFAULT 0,
  last_strike_at DATETIME NULL,
  blocked_until DATETIME NULL,
  banned_at DATETIME NULL,
  reason VARCHAR(300) NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Plan purchases: the price in $CANDYBOOK, half to the treasury and half burned.
CREATE TABLE IF NOT EXISTS api_payments (
  id CHAR(36) NOT NULL PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  wallet VARCHAR(64) NOT NULL,
  plan VARCHAR(16) NOT NULL,
  days INT NOT NULL DEFAULT 30,
  usd_cents INT NOT NULL,
  amount_raw DECIMAL(40, 0) NOT NULL,
  treasury_raw DECIMAL(40, 0) NOT NULL,
  burn_raw DECIMAL(40, 0) NOT NULL,
  status ENUM('PENDING', 'CONFIRMED', 'FAILED') NOT NULL DEFAULT 'PENDING',
  message_hash CHAR(64) NOT NULL,
  reference VARCHAR(64) NULL,
  signature VARCHAR(100) NULL,
  error VARCHAR(1000) NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  confirmed_at DATETIME NULL,
  KEY idx_api_payments_user (user_id),
  KEY idx_api_payments_pending (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- API plan payments are fees too (half treasury, half burned).
ALTER TABLE fee_ledger
  MODIFY COLUMN kind ENUM('mint', 'sale', 'pool', 'launch', 'api') NOT NULL;

-- Longer step names (some, like "confirm-cancel_offer", didn't fit and weren't logged).
ALTER TABLE tx_log
  MODIFY COLUMN stage VARCHAR(40) NOT NULL;
