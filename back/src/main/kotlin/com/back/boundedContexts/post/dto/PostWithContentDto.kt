package com.back.boundedContexts.post.dto

import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.model.PostSummarySource
import com.back.global.security.application.ContentHtmlTrustResult
import com.back.global.security.application.ContentHtmlTrustState
import com.back.global.security.application.HtmlContentSanitizer
import com.fasterxml.jackson.annotation.JsonIgnoreProperties
import io.swagger.v3.oas.annotations.media.Schema
import java.time.Instant

@JsonIgnoreProperties(ignoreUnknown = true)
data class PostWithContentDto(
    val id: Long,
    val createdAt: Instant,
    val modifiedAt: Instant,
    val authorId: Long,
    val authorName: String,
    val authorProfileImageUrl: String,
    val title: String,
    val content: String,
    val contentHtml: String?,
    val version: Long,
    val published: Boolean,
    val listed: Boolean,
    var tempDraft: Boolean = false,
    val likesCount: Int,
    val hitCount: Int,
    var actorCanModify: Boolean = false,
    var actorCanDelete: Boolean = false,
    val summary: String = "",
    val summarySource: PostSummarySource = PostSummarySource.NONE,
    val contentHtmlHash: String? = null,
    @field:Schema(allowableValues = [HtmlContentSanitizer.CURRENT_POLICY_VERSION])
    val contentHtmlSanitizerPolicyVersion: String? = null,
    val contentHtmlTrustState: ContentHtmlTrustState = ContentHtmlTrustState.UNKNOWN,
    val thumbnail: String? = null,
    val scheduledAt: Instant? = null,
    val publishedAt: Instant? = null,
    val seriesName: String? = null,
    val seriesOrder: Int? = null,
    val canonicalUrl: String? = null,
    val tags: List<String> = emptyList(),
    val category: List<String> = emptyList(),
    val wordCount: Int = 0,
    val readingMinutes: Int = 0,
    val slug: String? = null,
    val imageMetadata: Map<String, PostImageMetadataDto> = emptyMap(),
) {
    private constructor(
        post: Post,
        contentHtmlTrust: ContentHtmlTrustResult,
        meta: PostMetaExtractor.PostMeta,
        metrics: PostContentMetricsExtractor.ContentMetrics,
    ) : this(
        post.id,
        post.createdAt,
        post.modifiedAt,
        post.author.id,
        post.author.name,
        post.author.publishedProfileImageUrlVersionedOrDefault,
        post.title,
        post.content,
        contentHtmlTrust.contentHtml,
        post.version ?: 0L,
        post.published,
        post.listed,
        false,
        post.likesCount,
        post.hitCount,
        summary = post.summaryText.orEmpty(),
        summarySource = post.summarySource,
        contentHtmlHash = contentHtmlTrust.contentHtmlHash,
        contentHtmlSanitizerPolicyVersion = contentHtmlTrust.contentHtmlSanitizerPolicyVersion,
        contentHtmlTrustState = contentHtmlTrust.contentHtmlTrustState,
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
        slug = post.slug,
    )

    constructor(post: Post) : this(
        post,
        HtmlContentSanitizer.verifyStored(
            post.contentHtml,
            post.contentHtmlHash,
            post.contentHtmlSanitizerPolicyVersion,
            post.contentHtmlTrustState,
        ),
        PostMetaExtractor.extract(post.content),
        PostContentMetricsExtractor.extract(post.content, post.contentHtml),
    )
}
