CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_post_published_listed_published_at
    ON post (published_at DESC, id DESC)
    WHERE deleted_at IS NULL AND published = TRUE AND listed = TRUE AND is_temp_draft = FALSE;
