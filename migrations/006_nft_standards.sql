-- Creators pick the NFT standard at launch: Metaplex Core (default), Metaplex Legacy (Token Metadata)
-- or Compressed (Bubblegum v2, minted into a Core collection).
ALTER TABLE collections
  ADD COLUMN standard ENUM('core', 'legacy', 'compressed') NOT NULL DEFAULT 'core',
  ADD COLUMN lookup_table VARCHAR(64) NULL,
  ADD COLUMN merkle_tree VARCHAR(64) NULL,
  ADD COLUMN tree_depth INT NULL,
  ADD COLUMN authority_moved INT NOT NULL DEFAULT 0;

ALTER TABLE mints
  ADD KEY idx_mints_item (collection_id, item_idx);
