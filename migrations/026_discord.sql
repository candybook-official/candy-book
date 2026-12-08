-- Discord holder roles: the Candybook bot joins any Discord server; its admins map NFT collections (or tokens)
-- to roles, members link their wallet once and the bot keeps their roles in step with what they hold.
-- Free for servers whose rules only use collections launched on Candybook; others get 30 days free, then
-- pay monthly in $CANDYBOOK.

CREATE TABLE IF NOT EXISTS discord_guilds (
  guild_id VARCHAR(24) NOT NULL PRIMARY KEY,
  name VARCHAR(100) NOT NULL DEFAULT '',
  icon VARCHAR(64) NULL,
  owner_user_id BIGINT UNSIGNED NULL,           -- the Candybook account that set it up (pays)
  setup_discord_id VARCHAR(24) NULL,
  trial_until DATETIME NULL,                    -- set the first time a rule uses an outside collection
  paid_until DATETIME NULL,
  removed TINYINT(1) NOT NULL DEFAULT 0,        -- the bot was removed from the server
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS discord_rules (
  id CHAR(36) NOT NULL PRIMARY KEY,
  guild_id VARCHAR(24) NOT NULL,
  kind ENUM('nft', 'token') NOT NULL DEFAULT 'nft',
  address VARCHAR(44) NOT NULL,                 -- collection address, or token mint
  label VARCHAR(80) NOT NULL DEFAULT '',        -- collection / token name
  candybook TINYINT(1) NOT NULL DEFAULT 0,      -- a collection launched on Candybook (free)
  token_program VARCHAR(44) NULL,
  token_decimals TINYINT UNSIGNED NULL,
  min_amount DECIMAL(40, 0) NOT NULL DEFAULT 1, -- NFTs held, or raw token units
  role_id VARCHAR(24) NOT NULL,
  role_name VARCHAR(100) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_drules_guild (guild_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A Discord account's verified wallet (signed in to Candybook with it). One wallet per Discord account.
CREATE TABLE IF NOT EXISTS discord_links (
  discord_user_id VARCHAR(24) NOT NULL PRIMARY KEY,
  discord_name VARCHAR(100) NOT NULL DEFAULT '',
  user_id BIGINT UNSIGNED NOT NULL,
  wallet VARCHAR(44) NOT NULL,
  linked_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_dlinks_wallet (wallet),
  KEY idx_dlinks_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Members the bot manages in each server, and which of its roles it gave them (it only ever removes those).
CREATE TABLE IF NOT EXISTS discord_members (
  guild_id VARCHAR(24) NOT NULL,
  discord_user_id VARCHAR(24) NOT NULL,
  granted JSON NULL,
  checked_at DATETIME NULL,
  PRIMARY KEY (guild_id, discord_user_id),
  KEY idx_dmembers_checked (checked_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS discord_payments (
  id CHAR(36) NOT NULL PRIMARY KEY,
  guild_id VARCHAR(24) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  wallet VARCHAR(44) NOT NULL,
  months TINYINT UNSIGNED NOT NULL,
  usd_cents INT UNSIGNED NOT NULL,
  amount_raw DECIMAL(40, 0) NOT NULL,
  treasury_raw DECIMAL(40, 0) NOT NULL,
  burn_raw DECIMAL(40, 0) NOT NULL,
  message_hash VARCHAR(100) NOT NULL,
  reference VARCHAR(44) NULL,
  status ENUM('PENDING', 'CONFIRMED', 'FAILED') NOT NULL DEFAULT 'PENDING',
  signature VARCHAR(100) NULL,
  error VARCHAR(300) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_dpay_pending (status, created_at),
  KEY idx_dpay_guild (guild_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE fee_ledger
  MODIFY COLUMN kind ENUM('mint', 'sale', 'pool', 'launch', 'api', 'raffle', 'discord') NOT NULL;

INSERT IGNORE INTO settings (k, v) VALUES ('discord_usd_month', '10');
