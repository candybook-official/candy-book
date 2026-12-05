-- Phase 5: the admin panel. Admins can suspend a collection (hidden from explore, search and the
-- marketplace; minting and trading paused, holders can still cancel their listings and offers).
-- Every admin change is written to admin_actions.

ALTER TABLE collections
  ADD COLUMN suspended TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN suspended_reason VARCHAR(300) NULL,
  ADD COLUMN suspended_at DATETIME NULL;

CREATE TABLE IF NOT EXISTS admin_actions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  admin_user_id BIGINT UNSIGNED NOT NULL,
  admin_wallet VARCHAR(64) NULL,
  action VARCHAR(40) NOT NULL,
  target VARCHAR(64) NULL,
  details JSON NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_admin_actions_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
