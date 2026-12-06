-- Third-party NFTs on the marketplace. Any NFT from a verified on-chain collection (Metaplex Core,
-- Token Metadata incl. programmable NFTs, or compressed) can be listed, bought and offered on.
-- Each outside collection gets a row here (status 'EXTERNAL', external = 1) the first time one of its
-- NFTs is listed, offered on or opened. The launch worker never touches these rows (it only works on
-- its own statuses), and royalties on every sale are read from the NFT on chain, not from this row.
ALTER TABLE collections
  ADD COLUMN external TINYINT(1) NOT NULL DEFAULT 0,
  MODIFY COLUMN standard ENUM('core', 'legacy', 'compressed', 'pnft') NOT NULL DEFAULT 'core',
  ADD KEY idx_collections_address (collection_address);
