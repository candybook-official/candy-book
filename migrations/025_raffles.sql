-- Raffles: anyone puts up an NFT, SOL or a token as the prize; people buy tickets (priced in USD, paid
-- in $CANDYBOOK through Candybook); a provably fair draw picks the winners. The prize and the ticket
-- money wait in the Candybook raffle wallet; winners, the creator and refunded buyers claim their part.

CREATE TABLE IF NOT EXISTS raffles (
  id CHAR(36) NOT NULL PRIMARY KEY,
  creator_user_id BIGINT UNSIGNED NOT NULL,
  creator_wallet VARCHAR(44) NOT NULL,
  title VARCHAR(80) NOT NULL,
  description VARCHAR(1000) NULL,
  prize_kind ENUM('nft', 'sol', 'token') NOT NULL,
  prize_asset VARCHAR(44) NULL,                 -- NFT address
  prize_collection_id CHAR(36) NULL,            -- the NFT's collection row (Candybook or third-party)
  prize_mint VARCHAR(44) NULL,                  -- token prizes: the mint
  prize_program VARCHAR(44) NULL,               -- token prizes: token program
  prize_decimals TINYINT UNSIGNED NULL,
  prize_symbol VARCHAR(16) NULL,
  prize_raw DECIMAL(40, 0) NULL,                -- SOL (lamports) or token amount, for all winners together
  prize_name VARCHAR(80) NOT NULL,
  prize_image VARCHAR(500) NULL,
  winners TINYINT UNSIGNED NOT NULL DEFAULT 1,
  ticket_cents INT UNSIGNED NOT NULL,
  max_tickets INT UNSIGNED NOT NULL,
  max_per_wallet INT UNSIGNED NULL,
  min_tickets INT UNSIGNED NULL,                -- not reached by the end: everyone is refunded
  gate_collection VARCHAR(44) NULL,             -- holders of this collection only
  gate_name VARCHAR(80) NULL,
  starts_at DATETIME NULL,
  ends_at DATETIME NOT NULL,
  duration_hours SMALLINT UNSIGNED NOT NULL,
  status ENUM('PENDING', 'ACTIVE', 'DRAWN', 'REFUND', 'UNSOLD', 'CANCELLED', 'FAILED') NOT NULL DEFAULT 'PENDING',
  sold INT UNSIGNED NOT NULL DEFAULT 0,
  seed CHAR(64) NOT NULL,                       -- secret until the draw
  seed_hash CHAR(64) NOT NULL,                  -- published from the start
  draw_slot BIGINT UNSIGNED NULL,
  draw_blockhash VARCHAR(64) NULL,
  drawn_at DATETIME NULL,
  proceeds_tx CHAR(36) NULL,                    -- the creator's payout (pending or done)
  proceeds_until DATETIME NULL,
  proceeds_sig VARCHAR(100) NULL,
  reclaim_tx CHAR(36) NULL,                     -- the prize going back to the creator
  reclaim_until DATETIME NULL,
  reclaim_sig VARCHAR(100) NULL,
  hidden TINYINT(1) NOT NULL DEFAULT 0,         -- hidden by an admin
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_raffles_status (status, ends_at),
  KEY idx_raffles_creator (creator_user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS raffle_entries (
  id CHAR(36) NOT NULL PRIMARY KEY,
  raffle_id CHAR(36) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  wallet VARCHAR(44) NOT NULL,
  tickets INT UNSIGNED NOT NULL,
  first_ticket INT UNSIGNED NULL,               -- numbered when the payment lands
  usd_cents INT UNSIGNED NOT NULL,
  price_raw DECIMAL(40, 0) NOT NULL,            -- $CANDYBOOK for the tickets
  fee_bps SMALLINT UNSIGNED NOT NULL,
  fee_raw DECIMAL(40, 0) NOT NULL,
  treasury_raw DECIMAL(40, 0) NOT NULL,
  burn_raw DECIMAL(40, 0) NOT NULL,
  holder TINYINT(1) NOT NULL DEFAULT 0,
  status ENUM('PENDING', 'CONFIRMED', 'FAILED') NOT NULL DEFAULT 'PENDING',
  signature VARCHAR(100) NULL,
  refund_tx CHAR(36) NULL,
  refund_until DATETIME NULL,
  refund_sig VARCHAR(100) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_entries_raffle (raffle_id, status),
  KEY idx_entries_wallet (wallet)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS raffle_winners (
  raffle_id CHAR(36) NOT NULL,
  place TINYINT UNSIGNED NOT NULL,
  wallet VARCHAR(44) NOT NULL,
  user_id BIGINT UNSIGNED NULL,
  ticket INT UNSIGNED NOT NULL,
  prize_raw DECIMAL(40, 0) NULL,                -- token / SOL share
  claim_tx CHAR(36) NULL,
  claim_until DATETIME NULL,
  claim_sig VARCHAR(100) NULL,
  PRIMARY KEY (raffle_id, place),
  KEY idx_winners_wallet (wallet)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS raffle_txs (
  id CHAR(36) NOT NULL PRIMARY KEY,
  raffle_id CHAR(36) NOT NULL,
  kind ENUM('create', 'buy', 'claim', 'proceeds', 'refund', 'reclaim') NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  wallet VARCHAR(44) NOT NULL,
  entry_id CHAR(36) NULL,
  place TINYINT UNSIGNED NULL,
  message_hash VARCHAR(100) NOT NULL,
  reference VARCHAR(44) NULL,
  last_valid BIGINT UNSIGNED NULL,
  status ENUM('PENDING', 'CONFIRMED', 'FAILED') NOT NULL DEFAULT 'PENDING',
  signature VARCHAR(100) NULL,
  error VARCHAR(300) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_rtx_pending (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Raffle fees are fees too (treasury + burn, like any sale).
ALTER TABLE fee_ledger
  MODIFY COLUMN kind ENUM('mint', 'sale', 'pool', 'launch', 'api', 'raffle') NOT NULL;
