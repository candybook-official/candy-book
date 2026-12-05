-- The last block height at which a prepared trade can still land (its blockhash's lastValidBlockHeight).
-- Once the chain is past it, the worker settles the trade straight away instead of waiting minutes,
-- so a listing or pool NFT someone started buying and walked away from frees up within about a minute.
ALTER TABLE market_trades ADD COLUMN last_valid BIGINT UNSIGNED NULL;
ALTER TABLE pool_trades ADD COLUMN last_valid BIGINT UNSIGNED NULL;
