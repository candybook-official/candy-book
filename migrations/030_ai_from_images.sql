-- AI generator: collections made from your own images ("remix"), per-NFT names and descriptions
-- (typed or written by the AI writer), and the AI writer's settings.

ALTER TABLE ai_projects MODIFY mode ENUM('traits', 'variations', 'freeform', 'remix') NOT NULL;

ALTER TABLE ai_project_items
  ADD COLUMN name VARCHAR(64) NULL AFTER file,
  ADD COLUMN description VARCHAR(1000) NULL AFTER name,
  ADD COLUMN ref_file VARCHAR(200) NULL AFTER prompt;

INSERT IGNORE INTO settings (k, v) VALUES
  ('ai_writer_model', 'google/gemini-2.5-flash'),
  ('ai_writer_max_usd', '0.05');
