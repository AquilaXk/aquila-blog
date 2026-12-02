package com.back.boundedContexts.post.dto

import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.model.PostSummarySource
import com.back.standard.dto.page.PageDto
import com.back.standard.dto.page.PagedResult
import com.fasterxml.jackson.annotation.JsonCreator
import com.fasterxml.jackson.annotation.JsonIgnoreProperties
import java.time.Instant

@JsonIgnoreProperties(ignoreUnknown = true)
data class PostDto
    @JsonCreator
    constructor(
        val id: Long,
        val createdAt: Instant,
        val modifiedAt: Instant,
        val authorId: Long,
        val authorName: String,
        val authorProfileImgUrl: String,
        val title: String,
        val thumbnail: String? = null,
        val summary: String,
        val version: Long,
        val published: Boolean,
        val listed: Boolean,
        var tempDraft: Boolean = false,
        val likesCount: Int,
        val hitCount: Int,
        val tags: List<String> = emptyList(),
        val category: List<String> = emptyList(),
        val summarySource: PostSummarySource = PostSummarySource.NONE,
        val scheduledAt: Instant? = null,
        val publishedAt: Instant? = null,
        val seriesName: String? = null,
        val seriesOrder: Int? = null,
        val canonicalUrl: String? = null,
        val slug: String? = null,
    ) {
        constructor(post: Post) : this(
            post,
            post.thumbnail?.trim()?.takeIf(String::isNotBlank)
                ?: PostPreviewExtractor.extractThumbnail(post.content),
        )

        private constructor(
            post: Post,
            thumbnail: String?,
            meta: PostMetaExtractor.PostMeta,
        ) : this(
            post.id,
            post.createdAt,
            post.modifiedAt,
            post.author.id,
            post.author.name,
            post.author.publishedProfileImageUrlVersionedOrDefault,
            post.title,
            thumbnail,
            post.summaryText.orEmpty(),
            post.version ?: 0L,
            post.published,
            post.listed,
            post.isTempDraft,
            post.likesCount,
            post.hitCount,
            tags = meta.tags,
            category = meta.categories,
            summarySource = post.summarySource,
            scheduledAt = post.scheduledAt,
            publishedAt = post.publishedAt ?: if (post.published) post.createdAt else null,
            seriesName = post.seriesName,
            seriesOrder = post.seriesOrder,
            canonicalUrl = post.canonicalUrl,
            slug = post.slug,
        )

        private constructor(
            post: Post,
            thumbnail: String?,
        ) : this(post, thumbnail, PostMetaExtractor.extract(post.content))

        fun forEventLog(preserveSlug: Boolean = published) = copy(title = "", summary = "", slug = if (preserveSlug) slug else null)

        companion object {
            fun toAdminPageDto(
                postPage: PagedResult<Post>,
                tempDraftPostIds: Set<Long>,
            ): PageDto<PostDto> =
                PageDto(
                    postPage.map { post ->
                        PostDto(post).apply {
                            tempDraft = post.id in tempDraftPostIds
                        }
                    },
                )
        }
    }
