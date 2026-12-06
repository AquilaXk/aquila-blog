package com.back.boundedContexts.post.application.port.output

import com.back.boundedContexts.post.dto.PostImageMetadataDto

interface PostImageReferenceRepositoryPort {
    data class Match(
        val objectKey: String,
        val postId: Long,
        val postActive: Boolean,
    )

    fun existsByPostIdAndObjectKey(
        postId: Long,
        objectKey: String,
    ): Boolean

    fun existsByObjectKey(objectKey: String): Boolean

    fun findFirstReferencingPostId(objectKey: String): Long?

    fun findImageReferencesByObjectKeys(objectKeys: Collection<String>): List<Match>

    fun existsPublicPostByObjectKey(objectKey: String): Boolean

    fun replacePostImageReferences(
        postId: Long,
        objectKeys: Collection<String>,
    )

    fun deletePostImageReferences(postId: Long)

    fun findObjectKeysByPostId(postId: Long): List<String>

    fun findImageMetadataByPostId(
        postId: Long,
        thumbnailUrlOrKey: String?,
    ): Map<String, PostImageMetadataDto>
}
