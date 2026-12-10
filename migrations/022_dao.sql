-- Candybook DAO (dao.candybook.fun): holders of the DAO collection vote on proposals, weighted by rarity.
-- Votes are wallet-signed messages (no gas); voting power is fixed by a snapshot taken when a vote opens.
-- Settings (collection, treasury, quorum...) live in the settings table under dao_* keys.

CREATE TABLE IF NOT EXISTS dao_proposals (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  wallet VARCHAR(44) NOT NULL,                 -- who proposed it
  user_id BIGINT UNSIGNED NULL,
  title VARCHAR(120) NOT NULL,
  body TEXT NOT NULL,
  kind ENUM('basic', 'choice') NOT NULL DEFAULT 'basic', -- basic: For / Against / Abstain
  options JSON NOT NULL,                       -- option labels; the last one is always Abstain
  duration_hours INT UNSIGNED NOT NULL,
  ask_amount DECIMAL(24, 9) NULL,              -- optional treasury request
  ask_token ENUM('SOL', 'TOKEN') NULL,
  ask_to VARCHAR(44) NULL,
  status ENUM('PENDING', 'REJECTED', 'ACTIVE', 'CANCELLED', 'EXECUTED') NOT NULL DEFAULT 'PENDING',
  review_note VARCHAR(300) NULL,
  start_at DATETIME NULL,
  end_at DATETIME NULL,
  total_power INT UNSIGNED NOT NULL DEFAULT 0, -- all voting power in the snapshot
  quorum_pct TINYINT UNSIGNED NOT NULL DEFAULT 10,
  executed_tx VARCHAR(120) NULL,
  opened_notified TINYINT(1) NOT NULL DEFAULT 0,
  ended_notified TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_dao_proposals_status (status, end_at),
  KEY idx_dao_proposals_wallet (wallet)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Voting power per wallet for one proposal, fixed when the vote opened.
CREATE TABLE IF NOT EXISTS dao_snapshots (
  proposal_id INT UNSIGNED NOT NULL,
  wallet VARCHAR(44) NOT NULL,
  nfts INT UNSIGNED NOT NULL DEFAULT 0,        -- NFTs the wallet held
  own_power INT UNSIGNED NOT NULL DEFAULT 0,   -- their rarity-weighted power
  delegate VARCHAR(44) NULL,                   -- set if they had handed their power to someone
  power INT UNSIGNED NOT NULL DEFAULT 0,       -- what they can vote with (own unless delegated + received)
  PRIMARY KEY (proposal_id, wallet)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS dao_votes (
  proposal_id INT UNSIGNED NOT NULL,
  wallet VARCHAR(44) NOT NULL,
  choice TINYINT UNSIGNED NOT NULL,
  power INT UNSIGNED NOT NULL,
  message TEXT NOT NULL,                       -- the exact text the wallet signed
  signature VARCHAR(120) NOT NULL,             -- base58 ed25519 signature, checkable by anyone
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (proposal_id, wallet),
  KEY idx_dao_votes_wallet (wallet)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS dao_delegations (
  wallet VARCHAR(44) NOT NULL PRIMARY KEY,
  delegate VARCHAR(44) NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_dao_delegations_delegate (delegate)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS dao_comments (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  proposal_id INT UNSIGNED NOT NULL,
  wallet VARCHAR(44) NOT NULL,
  body VARCHAR(1000) NOT NULL,
  hidden TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_dao_comments_proposal (proposal_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
