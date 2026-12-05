-- Marketplace upgrades: rarity + trait filters, offer expiry and quantity, floor/volume history.

-- One row per (item, trait), filled when a collection's rarity is worked out. Lets listings filter by trait.
CREATE TABLE IF NOT EXISTS item_traits (
  collection_id CHAR(36) NOT NULL,
  idx INT NOT NULL,
  trait_type VARCHAR(64) NOT NULL,
  value VARCHAR(128) NOT NULL,
  PRIMARY KEY (collection_id, idx, trait_type),
  KEY idx_item_traits_value (collection_id, trait_type, value)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE collection_items
  ADD COLUMN rarity_score DECIMAL(14, 4) NULL,
  ADD COLUMN rarity_rank INT NULL,
  ADD KEY idx_items_name (collection_id, name);

ALTER TABLE collections
  ADD COLUMN rarity_at DATETIME NULL;

-- Offers end after 1, 7 or 30 days (the locked tokens go back automatically); collection offers can be for
-- several NFTs. amount_raw and fee_raw are per NFT; the offerer locked (amount + fee) x quantity.
ALTER TABLE market_offers
  ADD COLUMN expires_at DATETIME NULL,
  ADD COLUMN quantity INT NOT NULL DEFAULT 1,
  ADD COLUMN filled INT NOT NULL DEFAULT 0,
  ADD COLUMN refund_sig VARCHAR(100) NULL,
  MODIFY COLUMN status ENUM('PENDING', 'ACTIVE', 'ACCEPTED', 'CANCELLED', 'FAILED', 'EXPIRED') NOT NULL DEFAULT 'PENDING',
  ADD KEY idx_offers_expiry (status, expires_at);

ALTER TABLE market_trades
  MODIFY COLUMN kind ENUM('list', 'delist', 'buy', 'offer', 'cancel_offer', 'accept', 'expire') NOT NULL;

-- Daily floor / listed snapshot per collection (the worker keeps today's row current).
CREATE TABLE IF NOT EXISTS market_daily (
  collection_id CHAR(36) NOT NULL,
  day DATE NOT NULL,
  floor_cents INT NULL,
  listed INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (collection_id, day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
