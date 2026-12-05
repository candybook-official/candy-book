-- Mints can stay open with no end date (until sold out or the creator ends them).
ALTER TABLE collections MODIFY end_at DATETIME NULL;
ALTER TABLE collection_phases MODIFY end_at DATETIME NULL;
