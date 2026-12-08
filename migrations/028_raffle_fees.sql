-- Raffle creation: a fee in $CANDYBOOK (half treasury, half burned) and, per winner, the SOL that sends
-- their prize automatically after the draw. Both are paid by the creator when the raffle starts.
ALTER TABLE raffles
  ADD COLUMN create_fee_raw DECIMAL(40, 0) NULL,
  ADD COLUMN create_fee_treasury_raw DECIMAL(40, 0) NULL,
  ADD COLUMN create_fee_burn_raw DECIMAL(40, 0) NULL,
  ADD COLUMN create_fee_cents INT UNSIGNED NULL,
  ADD COLUMN gas_lamports BIGINT UNSIGNED NULL,
  ADD COLUMN create_sig VARCHAR(100) NULL;

INSERT IGNORE INTO settings (k, v) VALUES ('raffle_fee_usd', '2');
