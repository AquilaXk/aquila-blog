package com.back.boundedContexts.post.application.port.output

import com.back.boundedContexts.post.dto.PostImageMetadataDto

interface PostImageReferenceRepositoryPort {
    fun existsByPostIdAndObjectKey(
        postId: Long,
        objectKey: String,
    ): Boolean

    fun existsByObjectKey(objectKey: String): Boolean

    fun findFirstReferencingPostId(objectKey: String): Long?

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
