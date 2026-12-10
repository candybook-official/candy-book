-- Featured projects: the banner carousel on the home page, managed from /admin > Featured.
-- Times are UTC. A banner shows while active = 1 and now is between starts_at and ends_at (either may be empty).

CREATE TABLE IF NOT EXISTS featured_banners (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(80) NOT NULL,              -- the project's name; also the image's alt text
  body VARCHAR(200) NULL,                  -- optional line under the title
  image_url VARCHAR(500) NOT NULL,         -- 3:1 banner (1500 x 500 recommended)
  link_url VARCHAR(500) NOT NULL,          -- where the button goes: https://... or a path on this site
  button_label VARCHAR(30) NOT NULL DEFAULT 'Learn more',
  show_text TINYINT(1) NOT NULL DEFAULT 1, -- print the title and line over the image (off when the art has its own text)
  active TINYINT(1) NOT NULL DEFAULT 1,
  sort INT NOT NULL DEFAULT 0,             -- lower comes first
  starts_at DATETIME NULL,
  ends_at DATETIME NULL,
  clicks INT UNSIGNED NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_featured_live (active, sort)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
