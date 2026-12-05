-- How buyers get their NFT: a random one (default) or the one they pick from the collection page.
ALTER TABLE collections
  ADD COLUMN mint_mode ENUM('random', 'pick') NOT NULL DEFAULT 'random';
