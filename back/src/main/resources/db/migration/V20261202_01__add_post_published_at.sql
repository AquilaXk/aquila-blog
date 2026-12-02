-- Expand phase: add nullable published_at column separate from draft created_at.
ALTER TABLE post
    ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ NULL;

-- Backfill existing published rows so legacy posts expose deterministic publication time.
UPDATE post
SET published_at = COALESCE(scheduled_at, created_at)
WHERE published = TRUE
  AND published_at IS NULL;
