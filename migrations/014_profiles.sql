-- Verified profiles: a user proves they run an X account the same way creators verify collections
-- (post a one-time code, paste the post's link). A verified X account belongs to one wallet at a time.

ALTER TABLE users
  ADD COLUMN x_handle VARCHAR(15) NULL,
  ADD COLUMN x_name VARCHAR(64) NULL,
  ADD COLUMN x_verified_at DATETIME NULL,
  ADD COLUMN x_verify_tweet_url VARCHAR(255) NULL,
  ADD COLUMN x_pending_handle VARCHAR(15) NULL,
  ADD COLUMN x_verify_code VARCHAR(32) NULL,
  ADD COLUMN x_verify_code_at DATETIME NULL,
  ADD UNIQUE KEY uq_users_x_handle (x_handle);
