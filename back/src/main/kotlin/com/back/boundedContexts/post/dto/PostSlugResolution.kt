package com.back.boundedContexts.post.dto

import com.fasterxml.jackson.annotation.JsonIgnoreProperties

sealed interface PostSlugResolution {
    data class Found(
        val postId: Long,
    ) : PostSlugResolution

    data class Redirect(
        val targetSlug: String,
    ) : PostSlugResolution

    data object NotFound : PostSlugResolution
}

@JsonIgnoreProperties(ignoreUnknown = true)
data class PostSlugResolveCacheDto(
    var kind: String = KIND_NOT_FOUND,
    var postId: Long? = null,
    var targetSlug: String? = null,
) {
    fun toResolution(): PostSlugResolution =
        when (kind) {
            KIND_FOUND ->
                postId?.takeIf { it > 0L }?.let { PostSlugResolution.Found(it) } ?: PostSlugResolution.NotFound
            KIND_REDIRECT ->
                targetSlug?.takeIf(String::isNotBlank)?.let { PostSlugResolution.Redirect(it) } ?: PostSlugResolution.NotFound
            else -> PostSlugResolution.NotFound
        }

    companion object {
        const val KIND_FOUND = "FOUND"
        const val KIND_REDIRECT = "REDIRECT"
        const val KIND_NOT_FOUND = "NOT_FOUND"

        fun from(resolution: PostSlugResolution): PostSlugResolveCacheDto =
            when (resolution) {
                is PostSlugResolution.Found ->
                    PostSlugResolveCacheDto(
                        kind = KIND_FOUND,
                        postId = resolution.postId,
                    )
                is PostSlugResolution.Redirect ->
                    PostSlugResolveCacheDto(
                        kind = KIND_REDIRECT,
                        targetSlug = resolution.targetSlug,
                    )
                PostSlugResolution.NotFound ->
                    PostSlugResolveCacheDto(
                        kind = KIND_NOT_FOUND,
                    )
            }
    }
}
