-- Extra links a creator shows on their collection page: [{ "label": "...", "url": "https://..." }].
ALTER TABLE collections
  ADD COLUMN links JSON NULL;
