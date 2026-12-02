package com.back.boundedContexts.post.application.port.output

import com.back.boundedContexts.post.dto.PostSlugResolution

interface PostSlugHistoryRepositoryPort {
    fun lockSlugResolution(slug: String) {}

    fun findConflictingSlugs(
        baseSlug: String,
        excludePostId: Long?,
    ): Set<String>

    fun deleteHistoryForPostAndSlug(
        postId: Long,
        slug: String,
    ): Int

    fun recordHistoryIfAbsent(
        postId: Long,
        slug: String,
    )

    fun resolvePublicSlug(slug: String): PostSlugResolution

    fun deleteHistoryByPostId(postId: Long)
}
