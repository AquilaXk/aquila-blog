package com.back.boundedContexts.post.adapter.persistence

import com.back.boundedContexts.post.application.port.output.PostSlugHistoryRepositoryPort
import com.back.boundedContexts.post.domain.PostSlugPolicy
import com.back.boundedContexts.post.dto.PostSlugResolution
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.stereotype.Repository

@Repository
class PostSlugHistoryJdbcRepository(
    private val jdbcTemplate: JdbcTemplate,
) : PostSlugHistoryRepositoryPort {
    override fun findConflictingSlugs(
        baseSlug: String,
        excludePostId: Long?,
    ): Set<String> {
        val safeExcludeId = excludePostId ?: -1L
        val prefixLimit = PostSlugPolicy.MAX_SLUG_LENGTH - COLLISION_SUFFIX_RESERVE_CHARS
        val likePattern =
            if (baseSlug.length <= prefixLimit) {
                "$baseSlug-%"
            } else {
                "${baseSlug.substring(0, prefixLimit)}%"
            }
        val results =
            jdbcTemplate.queryForList(
                FIND_CONFLICTING_SLUGS_SQL,
                String::class.java,
                safeExcludeId,
                baseSlug,
                likePattern,
                safeExcludeId,
                baseSlug,
                likePattern,
            )
        return results.filterNotNullTo(HashSet())
    }

    override fun deleteHistoryForPostAndSlug(
        postId: Long,
        slug: String,
    ): Int = jdbcTemplate.update(DELETE_HISTORY_FOR_POST_AND_SLUG_SQL, postId, slug)

    override fun recordHistoryIfAbsent(
        postId: Long,
        slug: String,
    ) {
        jdbcTemplate.update(INSERT_HISTORY_IF_ABSENT_SQL, postId, slug, postId, slug)
    }

    override fun resolvePublicSlug(slug: String): PostSlugResolution {
        val activePostId =
            jdbcTemplate
                .queryForList(FIND_ACTIVE_PUBLIC_POST_ID_SQL, Long::class.java, slug)
                .firstOrNull()
        if (activePostId != null) {
            return PostSlugResolution.Found(activePostId)
        }
        val targetSlug =
            jdbcTemplate
                .queryForList(FIND_REDIRECT_TARGET_SLUG_SQL, String::class.java, slug)
                .firstOrNull()
        if (targetSlug != null && targetSlug != slug) {
            return PostSlugResolution.Redirect(targetSlug)
        }
        return PostSlugResolution.NotFound
    }

    override fun deleteHistoryByPostId(postId: Long) {
        jdbcTemplate.update(DELETE_HISTORY_BY_POST_ID_SQL, postId)
    }

    private companion object {
        // 임의·조정 가능 값: 160자 슬러그 충돌 시 `-<digits>` 접미사 길이 확보를 위한 LIKE 접두사 여유 폭이다.
        private const val COLLISION_SUFFIX_RESERVE_CHARS = 12

        // 근거·제약 고정 값: 단일 SQL 스캔으로 충돌 후보(post + post_slug_history)를 수집하는 상한이다.
        private const val MAX_CONFLICT_QUERY_ROWS = 1000

        private const val FIND_CONFLICTING_SLUGS_SQL =
            """
            SELECT slug
            FROM (
                SELECT slug
                FROM post
                WHERE deleted_at IS NULL
                  AND slug IS NOT NULL
                  AND id <> ?
                  AND (slug = ? OR slug LIKE ? ESCAPE '\')
                UNION ALL
                SELECT slug
                FROM post_slug_history
                WHERE post_id <> ?
                  AND (slug = ? OR slug LIKE ? ESCAPE '\')
            ) conflicts
            LIMIT $MAX_CONFLICT_QUERY_ROWS
            """

        private const val DELETE_HISTORY_FOR_POST_AND_SLUG_SQL =
            "DELETE FROM post_slug_history WHERE post_id = ? AND slug = ?"

        private const val INSERT_HISTORY_IF_ABSENT_SQL =
            """
            INSERT INTO post_slug_history (id, post_id, slug, created_at)
            SELECT nextval('post_slug_history_seq'), ?, ?, CURRENT_TIMESTAMP
            WHERE NOT EXISTS (
                SELECT 1
                FROM post_slug_history
                WHERE post_id = ? AND slug = ?
            )
            """

        private const val FIND_ACTIVE_PUBLIC_POST_ID_SQL =
            """
            SELECT id
            FROM post
            WHERE slug = ?
              AND deleted_at IS NULL
              AND is_temp_draft = FALSE
              AND published = TRUE
            LIMIT 1
            """

        private const val FIND_REDIRECT_TARGET_SLUG_SQL =
            """
            SELECT p.slug
            FROM post_slug_history h
            JOIN post p ON p.id = h.post_id
            WHERE h.slug = ?
              AND p.deleted_at IS NULL
              AND p.is_temp_draft = FALSE
              AND p.published = TRUE
              AND p.slug IS NOT NULL
            LIMIT 1
            """

        private const val DELETE_HISTORY_BY_POST_ID_SQL =
            "DELETE FROM post_slug_history WHERE post_id = ?"
    }
}
