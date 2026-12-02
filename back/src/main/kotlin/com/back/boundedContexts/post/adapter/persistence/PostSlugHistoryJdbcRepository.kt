package com.back.boundedContexts.post.adapter.persistence

import com.back.boundedContexts.post.application.port.output.PostSlugHistoryRepositoryPort
import com.back.boundedContexts.post.domain.PostSlugPolicy
import com.back.boundedContexts.post.dto.PostSlugResolution
import org.springframework.jdbc.core.ConnectionCallback
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.jdbc.core.RowCallbackHandler
import org.springframework.stereotype.Repository
import org.springframework.transaction.support.TransactionSynchronizationManager

@Repository
class PostSlugHistoryJdbcRepository(
    private val jdbcTemplate: JdbcTemplate,
) : PostSlugHistoryRepositoryPort {
    override fun lockSlugResolution(slug: String) {
        if (!TransactionSynchronizationManager.isActualTransactionActive()) return
        val lockRoot = PostSlugPolicy.lockRootKey(slug)
        jdbcTemplate.query(
            "SELECT pg_advisory_xact_lock(?, ?)",
            RowCallbackHandler { },
            SLUG_RESOLUTION_LOCK_NAMESPACE.hashCode(),
            lockRoot.hashCode(),
        )
    }

    override fun findConflictingSlugs(
        baseSlug: String,
        excludePostId: Long?,
    ): Set<String> {
        val safeExcludeId = excludePostId ?: -1L
        val candidates = PostSlugPolicy.candidateSlugs(baseSlug)
        return jdbcTemplate.execute(
            ConnectionCallback { conn ->
                val sqlArray = conn.createArrayOf("varchar", candidates)
                try {
                    conn.prepareStatement(FIND_CONFLICTING_SLUGS_SQL).use { ps ->
                        ps.setLong(1, safeExcludeId)
                        ps.setArray(2, sqlArray)
                        ps.setLong(3, safeExcludeId)
                        ps.setArray(4, sqlArray)
                        ps.executeQuery().use { rs ->
                            val results = HashSet<String>()
                            while (rs.next()) {
                                rs.getString(1)?.let(results::add)
                            }
                            results
                        }
                    }
                } finally {
                    sqlArray.free()
                }
            },
        )
    }

    override fun deleteHistoryForPostAndSlug(
        postId: Long,
        slug: String,
    ): Int = jdbcTemplate.update(DELETE_HISTORY_FOR_POST_AND_SLUG_SQL, postId, slug)

    override fun recordHistoryIfAbsent(
        postId: Long,
        slug: String,
    ) {
        jdbcTemplate.update(INSERT_HISTORY_IF_ABSENT_SQL, postId, slug, slug)
    }

    override fun resolvePublicSlug(slug: String): PostSlugResolution =
        jdbcTemplate
            .query(
                RESOLVE_PUBLIC_SLUG_SQL,
                { rs, _ ->
                    val activePostId = rs.getObject("post_id")?.let { (it as Number).toLong() }
                    val targetSlug = rs.getString("target_slug")
                    when {
                        activePostId != null -> PostSlugResolution.Found(activePostId)
                        targetSlug != null && targetSlug != slug && PostSlugPolicy.isValidCanonicalSlug(targetSlug) ->
                            PostSlugResolution.Redirect(targetSlug)
                        else -> PostSlugResolution.NotFound
                    }
                },
                slug,
                slug,
            ).firstOrNull() ?: PostSlugResolution.NotFound

    override fun deleteHistoryByPostId(postId: Long) {
        jdbcTemplate.update(DELETE_HISTORY_BY_POST_ID_SQL, postId)
    }

    private companion object {
        private const val SLUG_RESOLUTION_LOCK_NAMESPACE = "post-slug-resolution"

        private const val FIND_CONFLICTING_SLUGS_SQL =
            """
            SELECT slug
            FROM post
            WHERE deleted_at IS NULL
              AND slug IS NOT NULL
              AND id <> ?
              AND slug = ANY (?)
            UNION ALL
            SELECT slug
            FROM post_slug_history
            WHERE post_id <> ?
              AND slug = ANY (?)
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
                WHERE slug = ?
            )
            ON CONFLICT (slug) DO NOTHING
            """

        private const val RESOLVE_PUBLIC_SLUG_SQL =
            """
            SELECT post_id, target_slug
            FROM (
                SELECT 1 AS priority, p.id AS post_id, NULL::varchar AS target_slug
                FROM post p
                WHERE p.slug = ?
                  AND p.deleted_at IS NULL
                  AND p.is_temp_draft = FALSE
                  AND p.published = TRUE
                UNION ALL
                SELECT 2 AS priority, NULL::bigint AS post_id, p.slug AS target_slug
                FROM post_slug_history h
                JOIN post p ON p.id = h.post_id
                WHERE h.slug = ?
                  AND p.deleted_at IS NULL
                  AND p.is_temp_draft = FALSE
                  AND p.published = TRUE
                  AND p.slug IS NOT NULL
            ) resolved
            ORDER BY priority ASC
            LIMIT 1
            """

        private const val DELETE_HISTORY_BY_POST_ID_SQL =
            "DELETE FROM post_slug_history WHERE post_id = ?"
    }
}
