-- Holds handed back early: a prepared mint / buy the buyer cancelled in their wallet stops counting
-- against the supply, the curve price and listings right away. It stays PENDING, so if it lands anyway
-- (it was signed somewhere else) the usual check still books it.

ALTER TABLE mints ADD COLUMN released TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE market_trades ADD COLUMN released TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE pool_trades ADD COLUMN released TINYINT(1) NOT NULL DEFAULT 0;
