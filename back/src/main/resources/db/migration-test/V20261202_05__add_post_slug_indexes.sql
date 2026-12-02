CREATE UNIQUE INDEX IF NOT EXISTS ux_post_slug_active ON post (slug) WHERE deleted_at IS NULL AND slug IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_post_slug_history_slug ON post_slug_history (slug);
CREATE INDEX IF NOT EXISTS idx_post_slug_history_post_id ON post_slug_history (post_id);
