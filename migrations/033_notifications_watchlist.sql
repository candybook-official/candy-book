-- Notifications (the bell in the header) and the watchlist (starred collections).

CREATE TABLE IF NOT EXISTS notifications (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  kind VARCHAR(24) NOT NULL,
  -- Same-kind news about the same thing (several sales in one collection) is folded into one row.
  group_key VARCHAR(120) NULL,
  count INT NOT NULL DEFAULT 1,
  title VARCHAR(200) NOT NULL,
  body VARCHAR(400) NULL,
  url VARCHAR(300) NULL,
  image VARCHAR(600) NULL,
  read_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY notif_user_time (user_id, updated_at),
  KEY notif_user_unread (user_id, read_at),
  KEY notif_user_group (user_id, group_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS watchlist (
  user_id BIGINT UNSIGNED NOT NULL,
  collection_id CHAR(36) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, collection_id),
  KEY watch_collection (collection_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
