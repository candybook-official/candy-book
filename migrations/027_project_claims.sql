-- Listed projects: anyone can add an outside Solana collection by its address (it gets an EXTERNAL row,
-- as when one of its NFTs is listed). Its creator claims it by signing with the update authority or a
-- verified creator wallet; then they can edit its page (description, links, cover, banner).
ALTER TABLE collections
  ADD COLUMN claimed_at DATETIME NULL,
  ADD COLUMN added_by BIGINT UNSIGNED NULL;

CREATE TABLE IF NOT EXISTS project_claims (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  collection_id CHAR(36) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  wallet VARCHAR(44) NOT NULL,
  proof ENUM('authority', 'creator') NOT NULL,
  message VARCHAR(400) NOT NULL,
  signature VARCHAR(120) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_claims_collection (collection_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
