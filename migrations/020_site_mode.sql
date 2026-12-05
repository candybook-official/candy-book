-- Site mode (switched in /admin > Site): a new database starts in coming-soon mode, so a fresh server
-- never opens the full site before an admin says so. A database that already has the setting keeps it.
INSERT IGNORE INTO settings (k, v) VALUES ('site_mode', 'soon');
