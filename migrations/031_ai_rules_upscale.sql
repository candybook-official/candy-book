-- AI generator: an optional upscale step for a collection's NFTs, and the model it uses (admin).
-- (Trait rules live in each collection's config.)

ALTER TABLE ai_project_items ADD COLUMN upscaled TINYINT(1) NOT NULL DEFAULT 0 AFTER ref_file;

INSERT IGNORE INTO settings (k, v) VALUES ('ai_upscale_model', '');
