-- Creator announcements to holders, and points seasons (rewards paid by an admin).

CREATE TABLE IF NOT EXISTS announcements (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  collection_id CHAR(36) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(120) NOT NULL,
  body VARCHAR(1000) NULL,
  url VARCHAR(300) NULL,
  -- the holders' bells are filled in the background
  status VARCHAR(12) NOT NULL DEFAULT 'QUEUED',
  sent INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ann_collection (collection_id, created_at),
  KEY ann_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS point_seasons (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(60) NOT NULL,
  starts_at DATETIME NOT NULL,
  ends_at DATETIME NOT NULL,
  rewards VARCHAR(500) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- An admin marks who was paid for a season (wallet, amount and the transaction).
CREATE TABLE IF NOT EXISTS point_payouts (
  season_id INT UNSIGNED NOT NULL,
  wallet VARCHAR(64) NOT NULL,
  place INT NOT NULL,
  points INT NOT NULL,
  amount VARCHAR(60) NULL,
  signature VARCHAR(100) NULL,
  paid_at DATETIME NULL,
  PRIMARY KEY (season_id, wallet)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE market_trades ADD KEY trades_confirmed (status, confirmed_at);
ALTER TABLE mints ADD KEY mints_confirmed (status, confirmed_at);
