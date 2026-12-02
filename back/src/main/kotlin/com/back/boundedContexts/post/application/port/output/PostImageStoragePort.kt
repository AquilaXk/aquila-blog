package com.back.boundedContexts.post.application.port.output

import java.io.InputStream

/**
 * 게시글/프로필 이미지를 외부 object storage에 저장하는 포트입니다.
 *
 * 업로드 요청은 `MultipartFile.bytes`의 전체 메모리 복사를 피하기 위해 stream과
 * Spring multipart metadata의 `contentLength`를 함께 전달합니다.
 */
interface PostImageStoragePort {
    data class UploadImageRequest(
        val inputStream: InputStream,
        val contentLength: Long,
        val contentType: String?,
        val originalFilename: String?,
    )

    data class StoredObject(
        val inputStream: InputStream,
        val contentType: String,
        val contentLength: Long?,
        val originalFilename: String? = null,
        val totalContentLength: Long? = null,
        val isPartialContent: Boolean = false,
        val rangeUnsatisfiable: Boolean = false,
        val partialStart: Long? = null,
        val partialEnd: Long? = null,
    )

    data class StoredObjectSummary(
        val objectKey: String,
        val size: Long,
    )

    data class StoredObjectListing(
        val objects: List<StoredObjectSummary>,
        val isTruncated: Boolean,
    )

    data class UploadImageResult(
        val key: String,
        val width: Int,
        val height: Int,
        val thumbHash: String?,
    )

    fun uploadPostImage(request: UploadImageRequest): UploadImageResult

    fun getPostImage(objectKey: String): StoredObject?

    fun getPostImage(
        objectKey: String,
        range: LongRange?,
    ): StoredObject?

    fun deletePostImage(objectKey: String)

    fun deletePostFile(objectKey: String)

    /**
     * Returns at most [limit] objects under [prefix], ordered stably by `objectKey`.
     * `isTruncated=true` means additional matching objects may exist beyond this result.
     */
    fun listObjects(
        prefix: String,
        limit: Int,
    ): StoredObjectListing
}
