-- Random items handed out by the server are remembered per wallet, so re-pressing Mint can't fish for a rare one.
ALTER TABLE mints
  ADD COLUMN random_pick TINYINT(1) NOT NULL DEFAULT 0,
  ADD KEY idx_mints_wallet_random (collection_id, wallet, random_pick, created_at);
