package com.back.boundedContexts.post.dto

import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.model.PostSummarySource
import com.back.global.security.application.ContentHtmlTrustState
import com.back.global.security.application.HtmlContentSanitizer
import com.fasterxml.jackson.annotation.JsonIgnoreProperties
import java.time.Instant

/**
 * 공개 상세 read 캐시를 메타/본문으로 분리하기 위한 캐시 전용 DTO입니다.
 * 본문이 큰 글은 content 캐시를 생략할 수 있어 Redis 메모리 폭주를 완화합니다.
 */
@JsonIgnoreProperties(ignoreUnknown = true)
data class PublicPostDetailMetaCacheDto(
    var id: Long = 0L,
    var createdAt: Instant = Instant.EPOCH,
    var modifiedAt: Instant = Instant.EPOCH,
    var authorId: Long = 0L,
    var authorName: String = "",
    var authorUsername: String = "",
    var authorProfileImageUrl: String = "",
    var authorProfileImageDirectUrl: String = "",
    var title: String = "",
    var version: Long = 0L,
    var published: Boolean = false,
    var listed: Boolean = false,
    var likesCount: Int = 0,
    var hitCount: Int = 0,
    var summary: String = "",
    var summarySource: PostSummarySource = PostSummarySource.NONE,
    var thumbnail: String? = null,
    var scheduledAt: Instant? = null,
    var publishedAt: Instant? = null,
    var seriesName: String? = null,
    var seriesOrder: Int? = null,
    var canonicalUrl: String? = null,
    var tags: List<String> = emptyList(),
    var category: List<String> = emptyList(),
    var wordCount: Int = 0,
    var readingMinutes: Int = 0,
) {
    fun merge(content: PublicPostDetailContentCacheDto): PostWithContentDto {
        val contentHtmlTrust = content.verifyContentHtmlTrust()
        return PostWithContentDto(
            id = id,
            createdAt = createdAt,
            modifiedAt = modifiedAt,
            authorId = authorId,
            authorName = authorName,
            authorUsername = authorUsername,
            authorProfileImageUrl = authorProfileImageUrl,
            authorProfileImageDirectUrl = authorProfileImageDirectUrl,
            title = title,
            content = content.content,
            contentHtml = contentHtmlTrust.contentHtml,
            version = version,
            published = published,
            listed = listed,
            likesCount = likesCount,
            hitCount = hitCount,
            summary = summary,
            summarySource = summarySource,
            contentHtmlHash = contentHtmlTrust.contentHtmlHash,
            contentHtmlSanitizerPolicyVersion = contentHtmlTrust.contentHtmlSanitizerPolicyVersion,
            contentHtmlTrustState = contentHtmlTrust.contentHtmlTrustState,
            thumbnail = thumbnail,
            scheduledAt = scheduledAt,
            publishedAt = publishedAt ?: if (published) createdAt else null,
            seriesName = seriesName,
            seriesOrder = seriesOrder,
            canonicalUrl = canonicalUrl,
            tags = tags,
            category = category,
            wordCount = wordCount,
            readingMinutes = readingMinutes,
        )
    }

    companion object {
        fun from(post: Post): PublicPostDetailMetaCacheDto {
            val authorProfileImageUrl = post.author.publishedProfileImageUrlVersionedOrDefault
            val meta = PostMetaExtractor.extract(post.content)
            val metrics = PostContentMetricsExtractor.extract(post.content, post.contentHtml)
            return PublicPostDetailMetaCacheDto(
                id = post.id,
                createdAt = post.createdAt,
                modifiedAt = post.modifiedAt,
                authorId = post.author.id,
                authorName = post.author.name,
                authorUsername = post.author.name,
                authorProfileImageUrl = authorProfileImageUrl,
                authorProfileImageDirectUrl = authorProfileImageUrl,
                title = post.title,
                version = post.version ?: 0L,
                published = post.published,
                listed = post.listed,
                likesCount = post.likesCount,
                hitCount = post.hitCount,
                summary = post.summaryText.orEmpty(),
                summarySource = post.summarySource,
                thumbnail = post.thumbnail ?: PostPreviewExtractor.extractThumbnail(post.content),
                scheduledAt = post.scheduledAt,
                publishedAt = post.publishedAt ?: if (post.published) post.createdAt else null,
                seriesName = post.seriesName,
                seriesOrder = post.seriesOrder,
                canonicalUrl = post.canonicalUrl,
                tags = meta.tags,
                category = meta.categories,
                wordCount = metrics.wordCount,
                readingMinutes = metrics.readingMinutes,
            )
        }
    }
}

data class PublicPostDetailContentCacheDto(
    var content: String = "",
    var contentHtml: String? = null,
    var contentHtmlHash: String? = null,
    var contentHtmlSanitizerPolicyVersion: String? = null,
    var contentHtmlTrustState: ContentHtmlTrustState = ContentHtmlTrustState.UNKNOWN,
) {
    fun verifyContentHtmlTrust() =
        HtmlContentSanitizer.verifyStored(
            contentHtml,
            contentHtmlHash,
            contentHtmlSanitizerPolicyVersion,
            contentHtmlTrustState,
        )

    companion object {
        fun from(post: Post): PublicPostDetailContentCacheDto =
            PublicPostDetailContentCacheDto(
                content = post.content,
                contentHtml = post.contentHtml,
                contentHtmlHash = post.contentHtmlHash,
                contentHtmlSanitizerPolicyVersion = post.contentHtmlSanitizerPolicyVersion,
                contentHtmlTrustState = post.contentHtmlTrustState ?: ContentHtmlTrustState.UNKNOWN,
            )
    }
}

@JsonIgnoreProperties(ignoreUnknown = true)
data class PublicPostDetailSnapshotCacheDto(
    var id: Long = 0L,
    var createdAt: Instant = Instant.EPOCH,
    var modifiedAt: Instant = Instant.EPOCH,
    var authorId: Long = 0L,
    var authorName: String = "",
    var authorUsername: String = "",
    var authorProfileImageUrl: String = "",
    var authorProfileImageDirectUrl: String = "",
    var title: String = "",
    var content: String = "",
    var contentHtml: String? = null,
    var contentHtmlHash: String? = null,
    var contentHtmlSanitizerPolicyVersion: String? = null,
    var contentHtmlTrustState: ContentHtmlTrustState = ContentHtmlTrustState.UNKNOWN,
    var version: Long = 0L,
    var published: Boolean = false,
    var listed: Boolean = false,
    var likesCount: Int = 0,
    var hitCount: Int = 0,
    var summary: String = "",
    var summarySource: PostSummarySource = PostSummarySource.NONE,
    var thumbnail: String? = null,
    var scheduledAt: Instant? = null,
    var publishedAt: Instant? = null,
    var seriesName: String? = null,
    var seriesOrder: Int? = null,
    var canonicalUrl: String? = null,
    var tags: List<String> = emptyList(),
    var category: List<String> = emptyList(),
    var wordCount: Int = 0,
    var readingMinutes: Int = 0,
) {
    fun toPostWithContentDto(): PostWithContentDto {
        val contentHtmlTrust =
            HtmlContentSanitizer.verifyStored(
                contentHtml,
                contentHtmlHash,
                contentHtmlSanitizerPolicyVersion,
                contentHtmlTrustState,
            )
        return PostWithContentDto(
            id = id,
            createdAt = createdAt,
            modifiedAt = modifiedAt,
            authorId = authorId,
            authorName = authorName,
            authorUsername = authorUsername,
            authorProfileImageUrl = authorProfileImageUrl,
            authorProfileImageDirectUrl = authorProfileImageDirectUrl,
            title = title,
            content = content,
            contentHtml = contentHtmlTrust.contentHtml,
            version = version,
            published = published,
            listed = listed,
            likesCount = likesCount,
            hitCount = hitCount,
            summary = summary,
            summarySource = summarySource,
            contentHtmlHash = contentHtmlTrust.contentHtmlHash,
            contentHtmlSanitizerPolicyVersion = contentHtmlTrust.contentHtmlSanitizerPolicyVersion,
            contentHtmlTrustState = contentHtmlTrust.contentHtmlTrustState,
            thumbnail = thumbnail,
            scheduledAt = scheduledAt,
            publishedAt = publishedAt ?: if (published) createdAt else null,
            seriesName = seriesName,
            seriesOrder = seriesOrder,
            canonicalUrl = canonicalUrl,
            tags = tags,
            category = category,
            wordCount = wordCount,
            readingMinutes = readingMinutes,
        )
    }

    companion object {
        fun from(detail: PostWithContentDto): PublicPostDetailSnapshotCacheDto =
            PublicPostDetailSnapshotCacheDto(
                id = detail.id,
                createdAt = detail.createdAt,
                modifiedAt = detail.modifiedAt,
                authorId = detail.authorId,
                authorName = detail.authorName,
                authorUsername = detail.authorUsername,
                authorProfileImageUrl = detail.authorProfileImageUrl,
                authorProfileImageDirectUrl = detail.authorProfileImageDirectUrl,
                title = detail.title,
                content = detail.content,
                contentHtml = detail.contentHtml,
                contentHtmlHash = detail.contentHtmlHash,
                contentHtmlSanitizerPolicyVersion = detail.contentHtmlSanitizerPolicyVersion,
                contentHtmlTrustState = detail.contentHtmlTrustState,
                version = detail.version,
                published = detail.published,
                listed = detail.listed,
                likesCount = detail.likesCount,
                hitCount = detail.hitCount,
                summary = detail.summary,
                summarySource = detail.summarySource,
                thumbnail = detail.thumbnail,
                scheduledAt = detail.scheduledAt,
                publishedAt = detail.publishedAt ?: if (detail.published) detail.createdAt else null,
                seriesName = detail.seriesName,
                seriesOrder = detail.seriesOrder,
                canonicalUrl = detail.canonicalUrl,
                tags = detail.tags,
                category = detail.category,
                wordCount = detail.wordCount,
                readingMinutes = detail.readingMinutes,
            )
    }
}
