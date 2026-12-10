-- Email notifications (a verified address per user, which kinds to email) and a daily email cap.

ALTER TABLE users
  ADD COLUMN email VARCHAR(190) NULL,
  ADD COLUMN email_verified_at DATETIME NULL,
  ADD COLUMN email_pending VARCHAR(190) NULL,
  ADD COLUMN email_code VARCHAR(12) NULL,
  ADD COLUMN email_code_at DATETIME NULL,
  ADD COLUMN email_tries INT NOT NULL DEFAULT 0,
  ADD COLUMN email_kinds VARCHAR(200) NULL,
  ADD COLUMN email_day DATE NULL,
  ADD COLUMN email_count INT NOT NULL DEFAULT 0;
