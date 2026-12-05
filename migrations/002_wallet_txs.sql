-- Every buy / sell / withdraw attempt from the wallet page.
CREATE TABLE IF NOT EXISTS wallet_txs (
  id CHAR(36) NOT NULL PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  wallet VARCHAR(64) NOT NULL,
  kind ENUM('BUY', 'SELL', 'WITHDRAW_SOL', 'WITHDRAW_TOKEN') NOT NULL,
  status ENUM('PENDING', 'CONFIRMED', 'FAILED') NOT NULL DEFAULT 'PENDING',
  usd_cents INT NULL,
  sol_lamports DECIMAL(40, 0) NULL,
  token_amount DECIMAL(40, 0) NULL,
  to_address VARCHAR(64) NULL,
  route VARCHAR(16) NULL,
  signature VARCHAR(100) NULL,
  error VARCHAR(1000) NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  confirmed_at TIMESTAMP NULL,
  KEY idx_wallet_txs_user (user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Step-by-step log of every transaction (prepare, simulate, send, confirm), for debugging.
CREATE TABLE IF NOT EXISTS tx_log (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NULL,
  kind VARCHAR(32) NOT NULL,
  ref_id CHAR(36) NULL,
  stage VARCHAR(16) NOT NULL,
  ok TINYINT(1) NOT NULL,
  message VARCHAR(500) NOT NULL,
  details JSON NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_tx_log_ref (ref_id),
  KEY idx_tx_log_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
