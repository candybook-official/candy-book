CREATE TABLE IF NOT EXISTS users (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  privy_user_id VARCHAR(64) NOT NULL,
  wallet_address VARCHAR(64) NULL,
  x_username VARCHAR(64) NULL,
  is_admin TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_users_privy (privy_user_id),
  KEY idx_users_wallet (wallet_address)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS settings (
  k VARCHAR(64) NOT NULL PRIMARY KEY,
  v TEXT NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO settings (k, v) VALUES
  ('fee_bps', '250'),
  ('holder_fee_bps', '150'),
  ('holder_threshold_usd', '100'),
  ('launch_fee_usd', '10');

-- Every fee taken, one row per transaction. Amounts are raw token units.
CREATE TABLE IF NOT EXISTS fee_ledger (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tx_signature VARCHAR(100) NOT NULL,
  kind ENUM('mint', 'sale', 'pool', 'launch') NOT NULL,
  payer_wallet VARCHAR(64) NOT NULL,
  gross_raw DECIMAL(40, 0) NOT NULL,
  fee_bps INT NOT NULL,
  fee_raw DECIMAL(40, 0) NOT NULL,
  treasury_raw DECIMAL(40, 0) NOT NULL,
  burn_raw DECIMAL(40, 0) NOT NULL,
  holder TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_fee_tx (tx_signature),
  KEY idx_fee_payer (payer_wallet)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
