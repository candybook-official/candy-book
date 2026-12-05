-- Protected launches (optional creator escrow): the creator's share of mint money is held in the
-- ESCROW wallet and paid out to their payout wallets in two halves: when the mint ends (sold out or
-- closed), and 14 days after that.
ALTER TABLE collections
  ADD COLUMN escrow TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN escrow_raw DECIMAL(40, 0) NOT NULL DEFAULT 0,
  ADD COLUMN escrow_released_raw DECIMAL(40, 0) NOT NULL DEFAULT 0,
  ADD COLUMN escrow_stage ENUM('holding', 'half', 'done') NOT NULL DEFAULT 'holding',
  ADD COLUMN escrow_second_at DATETIME NULL;

ALTER TABLE mints
  ADD COLUMN escrow_raw DECIMAL(40, 0) NOT NULL DEFAULT 0;

-- Each payout from escrow (the signature is saved before sending, so a retry never pays twice).
CREATE TABLE IF NOT EXISTS escrow_releases (
  id CHAR(36) NOT NULL PRIMARY KEY,
  collection_id CHAR(36) NOT NULL,
  stage ENUM('first', 'second') NOT NULL,
  amount_raw DECIMAL(40, 0) NOT NULL,
  signature VARCHAR(100) NOT NULL,
  status ENUM('SENT', 'CONFIRMED', 'FAILED') NOT NULL DEFAULT 'SENT',
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_escrow_releases (collection_id, stage, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
