-- Verified profiles show the X account's picture, name and follower counts (refreshed every few hours).

ALTER TABLE users
  ADD COLUMN x_avatar VARCHAR(500) NULL,
  ADD COLUMN x_followers INT UNSIGNED NULL,
  ADD COLUMN x_following INT UNSIGNED NULL,
  ADD COLUMN x_synced_at DATETIME NULL,
  ADD KEY idx_users_x_name (x_name);
