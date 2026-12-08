-- AI generator: image models (switched on/off by admins), prepaid AI credits (paid in $CANDYBOOK to the
-- AI vault), generations, collection projects (trait layers, prompt variations, freeform) and creator
-- styles. Amounts in credits are USD micro-units (1 = $0.000001) so prices never round to zero.

CREATE TABLE IF NOT EXISTS ai_models (
  endpoint_id VARCHAR(160) NOT NULL PRIMARY KEY,
  name VARCHAR(160) NOT NULL DEFAULT '',
  category VARCHAR(40) NOT NULL DEFAULT '',
  description VARCHAR(600) NOT NULL DEFAULT '',
  thumbnail VARCHAR(500) NULL,
  unit VARCHAR(40) NULL,                       -- billing unit: image, megapixels, steps, ...
  unit_price DECIMAL(18, 8) NULL,              -- USD per unit (provider cost)
  priceable TINYINT(1) NOT NULL DEFAULT 0,     -- the cost of a run can be known before it starts
  inputs JSON NULL,                            -- the model's input fields (from its schema)
  required_inputs JSON NULL,
  outputs JSON NULL,
  takes_images TINYINT(1) NOT NULL DEFAULT 0,  -- accepts reference / source images
  transparent TINYINT(1) NOT NULL DEFAULT 0,   -- can output a transparent background
  takes_loras TINYINT(1) NOT NULL DEFAULT 0,
  paired_ids JSON NULL,                        -- training ⇄ inference endpoints
  enabled TINYINT(1) NOT NULL DEFAULT 0,
  sort INT NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  synced_at DATETIME NULL,
  KEY idx_aimodels_cat (category, enabled)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ai_accounts (
  user_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  balance BIGINT NOT NULL DEFAULT 0,           -- USD micro
  topped_up BIGINT NOT NULL DEFAULT 0,
  spent BIGINT NOT NULL DEFAULT 0,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Every credit movement: top-ups (+), charges (-), refunds (+).
CREATE TABLE IF NOT EXISTS ai_ledger (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  kind ENUM('topup', 'charge', 'refund', 'adjust') NOT NULL,
  amount BIGINT NOT NULL,                      -- USD micro, signed
  balance_after BIGINT NOT NULL,
  provider_cost BIGINT NULL,                   -- USD micro: what the run costs us (charges)
  job_id CHAR(36) NULL,
  ref VARCHAR(100) NULL,
  note VARCHAR(200) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_ailedger_user (user_id, created_at),
  UNIQUE KEY uq_ailedger_ref (kind, ref)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ai_topups (
  id CHAR(36) NOT NULL PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  wallet VARCHAR(44) NOT NULL,
  usd_cents INT UNSIGNED NOT NULL,
  amount_raw DECIMAL(40, 0) NOT NULL,
  message_hash VARCHAR(100) NOT NULL,
  reference VARCHAR(44) NULL,
  status ENUM('PENDING', 'CONFIRMED', 'FAILED') NOT NULL DEFAULT 'PENDING',
  signature VARCHAR(100) NULL,
  error VARCHAR(300) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_aitopups_pending (status, created_at),
  KEY idx_aitopups_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One model run.
CREATE TABLE IF NOT EXISTS ai_jobs (
  id CHAR(36) NOT NULL PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  project_id CHAR(36) NULL,
  purpose VARCHAR(30) NOT NULL DEFAULT 'free',  -- free, layer, item, cover, banner, hidden, cutout, train
  ref VARCHAR(80) NULL,                         -- what it fills in the project (layer id, item index, ...)
  endpoint_id VARCHAR(160) NOT NULL,
  input JSON NOT NULL,
  prompt VARCHAR(2000) NOT NULL DEFAULT '',
  status ENUM('QUEUED', 'RUNNING', 'DONE', 'FAILED') NOT NULL DEFAULT 'QUEUED',
  charge BIGINT NOT NULL DEFAULT 0,             -- USD micro charged
  provider_cost BIGINT NOT NULL DEFAULT 0,
  request_id VARCHAR(100) NULL,
  status_url VARCHAR(500) NULL,
  response_url VARCHAR(500) NULL,
  outputs JSON NULL,                            -- [{ file, width, height }]
  result JSON NULL,                             -- other outputs (e.g. a trained style file)
  error VARCHAR(400) NULL,
  attempts INT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at DATETIME NULL,
  expires_at DATETIME NOT NULL,
  KEY idx_aijobs_user (user_id, created_at),
  KEY idx_aijobs_active (status, created_at),
  KEY idx_aijobs_project (project_id, purpose)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A collection being made with the generator.
CREATE TABLE IF NOT EXISTS ai_projects (
  id CHAR(36) NOT NULL PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(80) NOT NULL,
  description VARCHAR(1000) NOT NULL DEFAULT '',
  mode ENUM('traits', 'variations', 'freeform') NOT NULL,
  config JSON NOT NULL,
  size INT UNSIGNED NOT NULL DEFAULT 0,
  status ENUM('DRAFT', 'GENERATING', 'RENDERING', 'READY', 'FAILED') NOT NULL DEFAULT 'DRAFT',
  progress INT NOT NULL DEFAULT 0,
  progress_total INT NOT NULL DEFAULT 0,
  message VARCHAR(300) NULL,
  cover_file VARCHAR(200) NULL,
  banner_file VARCHAR(200) NULL,
  hidden_file VARCHAR(200) NULL,
  zip_file VARCHAR(200) NULL,
  zip_bytes BIGINT UNSIGNED NULL,
  launched_collection_id CHAR(36) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  KEY idx_aiprojects_user (user_id, created_at),
  KEY idx_aiprojects_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The NFTs of a project, in order.
CREATE TABLE IF NOT EXISTS ai_project_items (
  project_id CHAR(36) NOT NULL,
  idx INT UNSIGNED NOT NULL,
  file VARCHAR(200) NULL,
  attributes JSON NULL,
  prompt VARCHAR(2000) NULL,
  job_id CHAR(36) NULL,
  PRIMARY KEY (project_id, idx)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A creator's trained style (LoRA).
CREATE TABLE IF NOT EXISTS ai_styles (
  id CHAR(36) NOT NULL PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(60) NOT NULL,
  trigger_word VARCHAR(40) NOT NULL,
  trainer_id VARCHAR(160) NOT NULL,
  inference_id VARCHAR(160) NULL,
  job_id CHAR(36) NULL,
  status ENUM('TRAINING', 'READY', 'FAILED') NOT NULL DEFAULT 'TRAINING',
  lora_url VARCHAR(600) NULL,
  images INT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_aistyles_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO settings (k, v) VALUES
  ('ai_multiplier', '3'),
  ('ai_min_topup_usd', '25'),
  ('ai_cutout_model', ''),
  ('ai_trainer_model', '');
