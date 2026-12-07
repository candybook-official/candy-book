-- Featured banners: an optional second image for dark mode (empty: the main image shows in both themes).
ALTER TABLE featured_banners ADD COLUMN image_dark_url VARCHAR(500) NULL AFTER image_url;
