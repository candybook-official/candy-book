-- Price alerts on watched collections, mint reminders, and reports of collections (copies, scams).

CREATE TABLE IF NOT EXISTS price_alerts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  collection_id CHAR(36) NOT NULL,
  -- floor: the floor drops to usd_cents or below (fires once, then switches off)
  -- rank:  a new listing of rarity rank max_rank or better (at usd_cents or less, if set)
  kind VARCHAR(8) NOT NULL,
  usd_cents INT NULL,
  max_rank INT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  checked_at DATETIME NULL,
  fired_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY alert_user (user_id),
  KEY alert_active (active, collection_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mint_reminders (
  user_id BIGINT UNSIGNED NOT NULL,
  collection_id CHAR(36) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  notified_at DATETIME NULL,
  PRIMARY KEY (user_id, collection_id),
  KEY reminder_pending (notified_at, collection_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS collection_reports (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  collection_id CHAR(36) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  reason VARCHAR(24) NOT NULL,
  details VARCHAR(1000) NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'OPEN',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  handled_at DATETIME NULL,
  UNIQUE KEY report_once (collection_id, user_id),
  KEY report_status (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
