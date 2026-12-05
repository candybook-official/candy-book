-- Payment safety.
-- reference: a random address added (read-only) to every transaction the server co-signs, so the worker
-- can find it on chain even if it was sent some other way than through the site, and book it.
-- refund_pending: a SOL refund that was signed and sent but not yet seen confirmed ({ signature, lastValid }),
-- so a retry checks it instead of paying twice.

ALTER TABLE mints
  ADD COLUMN reference VARCHAR(64) NULL,
  ADD KEY idx_mints_pending (status, created_at);

ALTER TABLE pool_trades
  ADD COLUMN reference VARCHAR(64) NULL,
  ADD KEY idx_pool_trades_pending (status, created_at);

ALTER TABLE market_trades
  ADD COLUMN reference VARCHAR(64) NULL,
  ADD KEY idx_market_trades_pending (status, created_at);

ALTER TABLE launch_payments
  ADD COLUMN reference VARCHAR(64) NULL,
  ADD KEY idx_launch_payments_pending (status, created_at);

ALTER TABLE airdrops
  ADD COLUMN reference VARCHAR(64) NULL,
  ADD COLUMN refund_pending VARCHAR(300) NULL;

ALTER TABLE collections
  ADD COLUMN refund_pending VARCHAR(300) NULL;
