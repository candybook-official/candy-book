-- Phase 2.5: mint phases (price / limit / allowlist / holder gate per phase), split payouts,
-- hidden mint + reveal, referrals, airdrops, featured drops, banner from the zip.

ALTER TABLE collections
  ADD COLUMN guard_version TINYINT NOT NULL DEFAULT 2,
  ADD COLUMN featured TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN featured_at DATETIME NULL,
  ADD COLUMN referral_bps INT NOT NULL DEFAULT 0,
  ADD COLUMN hidden TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN hidden_entry VARCHAR(300) NULL,
  ADD COLUMN hidden_mime VARCHAR(40) NULL,
  ADD COLUMN hidden_size BIGINT NULL,
  ADD COLUMN hidden_uri VARCHAR(200) NULL,
  ADD COLUMN hidden_image_url VARCHAR(300) NULL,
  ADD COLUMN reveal_seed CHAR(64) NULL,
  ADD COLUMN reveal_hash CHAR(64) NULL,
  ADD COLUMN reveal_requested TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN revealed_at DATETIME NULL,
  ADD COLUMN banner_entry VARCHAR(300) NULL;

-- Collections already deployed before this migration use the old single-group guards.
UPDATE collections SET guard_version = 1 WHERE candy_machine IS NOT NULL;

CREATE TABLE IF NOT EXISTS collection_phases (
  collection_id CHAR(36) NOT NULL,
  idx INT NOT NULL,
  name VARCHAR(24) NOT NULL,
  start_at DATETIME NOT NULL,
  end_at DATETIME NOT NULL,
  price_cents INT NOT NULL DEFAULT 0,
  wallet_limit INT NULL,
  supply_cap INT NULL,
  gate ENUM('public', 'allowlist', 'nft', 'token') NOT NULL DEFAULT 'public',
  gate_collection VARCHAR(64) NULL,
  gate_min_usd INT NULL,
  PRIMARY KEY (collection_id, idx)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Existing collections become phases: allowlist window (if any) then public.
INSERT IGNORE INTO collection_phases (collection_id, idx, name, start_at, end_at, price_cents, wallet_limit, gate)
  SELECT id, 0, 'Allowlist', start_at, allowlist_end_at, price_cents, NULL, 'allowlist'
  FROM collections WHERE allowlist_end_at IS NOT NULL;
INSERT IGNORE INTO collection_phases (collection_id, idx, name, start_at, end_at, price_cents, wallet_limit, gate)
  SELECT id, IF(allowlist_end_at IS NULL, 0, 1), 'Public', COALESCE(allowlist_end_at, start_at), end_at, price_cents, NULL, 'public'
  FROM collections;

-- Allowlists now belong to a phase, with an optional limit per wallet.
ALTER TABLE collection_allowlist
  ADD COLUMN phase_idx INT NOT NULL DEFAULT 0,
  ADD COLUMN wallet_limit INT NULL,
  DROP PRIMARY KEY,
  ADD PRIMARY KEY (collection_id, phase_idx, wallet);

-- Where mint money goes (whole percentages adding up to 100). No rows = 100% to the creator.
CREATE TABLE IF NOT EXISTS collection_payouts (
  collection_id CHAR(36) NOT NULL,
  wallet VARCHAR(64) NOT NULL,
  pct INT NOT NULL,
  PRIMARY KEY (collection_id, wallet)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE mints
  ADD COLUMN kind ENUM('mint', 'airdrop') NOT NULL DEFAULT 'mint',
  ADD COLUMN phase_idx INT NULL,
  ADD COLUMN referrer VARCHAR(64) NULL,
  ADD COLUMN referral_raw DECIMAL(40, 0) NOT NULL DEFAULT 0,
  ADD COLUMN item_idx INT NULL,
  ADD COLUMN revealed TINYINT(1) NOT NULL DEFAULT 0,
  ADD KEY idx_mints_phase (collection_id, phase_idx, wallet),
  ADD KEY idx_mints_referrer (collection_id, referrer);

-- Creator airdrops: the creator pays rent + fees in SOL, the server mints to each wallet.
CREATE TABLE IF NOT EXISTS airdrops (
  id CHAR(36) NOT NULL PRIMARY KEY,
  collection_id CHAR(36) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  wallet VARCHAR(64) NOT NULL,
  status ENUM('PENDING', 'PAID', 'DONE', 'FAILED') NOT NULL DEFAULT 'PENDING',
  total INT NOT NULL,
  sent INT NOT NULL DEFAULT 0,
  deposit_lamports DECIMAL(40, 0) NOT NULL,
  spent_lamports DECIMAL(40, 0) NOT NULL DEFAULT 0,
  message_hash CHAR(64) NOT NULL,
  signature VARCHAR(100) NULL,
  error VARCHAR(1000) NULL,
  attempts INT NOT NULL DEFAULT 0,
  retry_at DATETIME NULL,
  refund_lamports DECIMAL(40, 0) NULL,
  refund_signature VARCHAR(100) NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_airdrops_collection (collection_id),
  KEY idx_airdrops_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS airdrop_items (
  airdrop_id CHAR(36) NOT NULL,
  idx INT NOT NULL,
  wallet VARCHAR(64) NOT NULL,
  asset VARCHAR(64) NULL,
  signature VARCHAR(100) NULL,
  PRIMARY KEY (airdrop_id, idx)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
