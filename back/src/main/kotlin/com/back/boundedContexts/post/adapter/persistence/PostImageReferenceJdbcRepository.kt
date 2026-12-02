package com.back.boundedContexts.post.adapter.persistence

import com.back.boundedContexts.post.application.port.output.PostImageReferenceRepositoryPort
import com.back.boundedContexts.post.dto.PostImageMetadataDto
import com.back.global.storage.application.UploadedFileUrlCodec
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.stereotype.Repository
import org.springframework.transaction.annotation.Transactional
import java.util.TreeMap

@Repository
class PostImageReferenceJdbcRepository(
    private val jdbcTemplate: JdbcTemplate,
) : PostImageReferenceRepositoryPort {
    @Transactional(readOnly = true)
    override fun existsByPostIdAndObjectKey(
        postId: Long,
        objectKey: String,
    ): Boolean {
        if (postId <= 0L || objectKey.isBlank()) return false
        val count =
            jdbcTemplate.queryForObject(
                """
                SELECT COUNT(1)
                FROM post_image_references
                WHERE post_id = ? AND object_key = ?
                """.trimIndent(),
                Long::class.java,
                postId,
                objectKey,
            ) ?: 0L
        return count > 0L
    }

    @Transactional(readOnly = true)
    override fun existsByObjectKey(objectKey: String): Boolean {
        if (objectKey.isBlank()) return false
        val count =
            jdbcTemplate.queryForObject(
                """
                SELECT COUNT(1)
                FROM post_image_references pir
                JOIN post p ON p.id = pir.post_id
                WHERE pir.object_key = ?
                  AND p.deleted_at IS NULL
                """.trimIndent(),
                Long::class.java,
                objectKey,
            ) ?: 0L
        return count > 0L
    }

    @Transactional(readOnly = true)
    override fun findFirstReferencingPostId(objectKey: String): Long? {
        if (objectKey.isBlank()) return null
        return jdbcTemplate
            .queryForList(
                """
                SELECT pir.post_id
                FROM post_image_references pir
                JOIN post p ON p.id = pir.post_id
                WHERE pir.object_key = ?
                  AND p.deleted_at IS NULL
                ORDER BY pir.post_id ASC
                LIMIT 1
                """.trimIndent(),
                Long::class.java,
                objectKey,
            ).firstOrNull()
    }

    @Transactional(readOnly = true)
    override fun existsPublicPostByObjectKey(objectKey: String): Boolean {
        if (objectKey.isBlank()) return false
        val count =
            jdbcTemplate.queryForObject(
                """
                SELECT COUNT(1)
                FROM post_image_references pir
                JOIN post p ON p.id = pir.post_id
                WHERE pir.object_key = ?
                  AND p.deleted_at IS NULL
                  AND p.published = TRUE
                  AND p.is_temp_draft = FALSE
                """.trimIndent(),
                Long::class.java,
                objectKey,
            ) ?: 0L
        return count > 0L
    }

    @Transactional
    override fun replacePostImageReferences(
        postId: Long,
        objectKeys: Collection<String>,
    ) {
        if (postId <= 0L) return

        val normalizedKeys =
            objectKeys
                .asSequence()
                .map(String::trim)
                .filter(String::isNotBlank)
                .distinct()
                .toList()

        jdbcTemplate.update(
            """
            DELETE FROM post_image_references
            WHERE post_id = ?
            """.trimIndent(),
            postId,
        )

        if (normalizedKeys.isEmpty()) return

        jdbcTemplate.batchUpdate(
            """
            INSERT INTO post_image_references (id, post_id, object_key, created_at, modified_at)
            VALUES (nextval('post_image_references_seq'), ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            ON CONFLICT (post_id, object_key) DO NOTHING
            """.trimIndent(),
            normalizedKeys,
            normalizedKeys.size,
        ) { preparedStatement, key ->
            preparedStatement.setLong(1, postId)
            preparedStatement.setString(2, key)
        }
    }

    @Transactional
    override fun deletePostImageReferences(postId: Long) {
        if (postId <= 0L) return
        jdbcTemplate.update(
            """
            DELETE FROM post_image_references
            WHERE post_id = ?
            """.trimIndent(),
            postId,
        )
    }

    @Transactional(readOnly = true)
    override fun findObjectKeysByPostId(postId: Long): List<String> {
        if (postId <= 0L) return emptyList()
        return jdbcTemplate.query(
            """
            SELECT object_key
            FROM post_image_references
            WHERE post_id = ?
            ORDER BY id ASC
            """.trimIndent(),
            { resultSet, _ -> resultSet.getString("object_key") },
            postId,
        )
    }

    @Transactional(readOnly = true)
    override fun findImageMetadataByPostId(
        postId: Long,
        thumbnailUrlOrKey: String?,
    ): Map<String, PostImageMetadataDto> {
        val thumbnailObjectKey = normalizeThumbnailObjectKey(thumbnailUrlOrKey)
        if (postId <= 0L && thumbnailObjectKey == null) return emptyMap()

        val rows =
            jdbcTemplate.query(
                """
                SELECT object_key, width, height, thumb_hash
                FROM (
                    SELECT uf.object_key, uf.width, uf.height, uf.thumb_hash
                    FROM post_image_references pir
                    INNER JOIN uploaded_file uf ON uf.object_key = pir.object_key
                    WHERE pir.post_id = ?
                      AND uf.deleted_at IS NULL
                      AND uf.status <> 'DELETED'
                      AND uf.width IS NOT NULL
                      AND uf.height IS NOT NULL
                      AND uf.width > 0
                      AND uf.height > 0
                    UNION
                    SELECT uf.object_key, uf.width, uf.height, uf.thumb_hash
                    FROM uploaded_file uf
                    WHERE uf.object_key = ?
                      AND uf.deleted_at IS NULL
                      AND uf.status <> 'DELETED'
                      AND uf.width IS NOT NULL
                      AND uf.height IS NOT NULL
                      AND uf.width > 0
                      AND uf.height > 0
                ) metadata
                ORDER BY object_key ASC
                """.trimIndent(),
                { resultSet, _ ->
                    val objectKey = resultSet.getString("object_key")
                    val canonicalPath = UploadedFileUrlCodec.buildRelativeImagePath(objectKey)
                    val metadata =
                        PostImageMetadataDto(
                            width = resultSet.getInt("width"),
                            height = resultSet.getInt("height"),
                            thumbHash = resultSet.getString("thumb_hash")?.takeIf { it.isNotBlank() },
                        )
                    canonicalPath to metadata
                },
                postId,
                thumbnailObjectKey ?: "",
            )
        if (rows.isEmpty()) return emptyMap()
        val result = TreeMap<String, PostImageMetadataDto>()
        for ((path, metadata) in rows) {
            result[path] = metadata
        }
        return result
    }

    private fun normalizeThumbnailObjectKey(thumbnailUrlOrKey: String?): String? {
        val trimmed = thumbnailUrlOrKey?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        UploadedFileUrlCodec.extractObjectKeyFromImageUrl(trimmed)?.let { return it }
        if (!trimmed.startsWith("/") && !trimmed.contains("://")) {
            return trimmed
                .substringBefore('?')
                .substringBefore('#')
                .trim()
                .takeIf { it.isNotEmpty() }
        }
        return null
    }
}
