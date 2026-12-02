ALTER TABLE post ADD COLUMN IF NOT EXISTS slug VARCHAR(160) NULL;

CREATE SEQUENCE IF NOT EXISTS post_slug_history_seq
    INCREMENT BY 1
    START WITH 1
    MINVALUE 1;

CREATE TABLE IF NOT EXISTS post_slug_history (
    id BIGINT NOT NULL DEFAULT nextval('post_slug_history_seq'),
    post_id BIGINT NOT NULL,
    slug VARCHAR(160) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT pk_post_slug_history PRIMARY KEY (id),
    CONSTRAINT fk_post_slug_history_post FOREIGN KEY (post_id) REFERENCES post (id) ON DELETE CASCADE
);

DO $$
DECLARE
    rec RECORD;
    raw_norm TEXT;
    base_slug TEXT;
    candidate TEXT;
    suffix INTEGER;
    suffix_text TEXT;
    max_base_len INTEGER;
    reserved_slugs CONSTANT TEXT[] := ARRAY[
        'slug',
        'feed',
        'explore',
        'search',
        'tags',
        'series',
        'sitemap',
        'bootstrap',
        'wikilink-catalog',
        'related',
        'mine',
        'temp',
        'images',
        'files',
        'new',
        'edit',
        'admin',
        'api',
        'member',
        'post',
        'system',
        'session',
        'actuator'
    ];
BEGIN
    FOR rec IN
        SELECT id, title
        FROM post
        WHERE deleted_at IS NULL
          AND slug IS NULL
        ORDER BY id ASC
    LOOP
        raw_norm := trim(
            both '-' from regexp_replace(
                lower(normalize(COALESCE(rec.title, ''), NFC)),
                '[^a-z0-9가-힣-]+',
                '-',
                'g'
            )
        );
        base_slug := trim(trailing '-' from left(raw_norm, 160));
        IF base_slug = '' OR base_slug ~ '^[0-9]+$' OR base_slug = ANY(reserved_slugs) THEN
            base_slug := 'post-' || rec.id::text;
        END IF;

        candidate := base_slug;
        suffix := 2;
        WHILE EXISTS (
            SELECT 1
            FROM post p
            WHERE p.deleted_at IS NULL
              AND p.slug = candidate
              AND p.id <> rec.id
        ) OR EXISTS (
            SELECT 1
            FROM post_slug_history h
            WHERE h.slug = candidate
        ) LOOP
            suffix_text := '-' || suffix::text;
            max_base_len := GREATEST(1, 160 - char_length(suffix_text));
            candidate := trim(trailing '-' from left(base_slug, max_base_len));
            IF candidate = '' THEN
                candidate := 'p' || suffix_text;
            ELSE
                candidate := candidate || suffix_text;
            END IF;
            suffix := suffix + 1;
        END LOOP;

        UPDATE post
        SET slug = candidate
        WHERE id = rec.id;
    END LOOP;
END
$$;
