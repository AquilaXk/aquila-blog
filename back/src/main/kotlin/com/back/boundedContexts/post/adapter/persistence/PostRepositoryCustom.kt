package com.back.boundedContexts.post.adapter.persistence

import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.domain.PostAttr
import com.back.boundedContexts.post.dto.PostInteractionReadStateDto
import com.back.boundedContexts.post.dto.PublicBacklinkCandidateProjection
import com.back.boundedContexts.post.dto.PublicPostDetailContentCacheDto
import com.back.boundedContexts.post.dto.PublicSearchFacetsResBody
import com.back.boundedContexts.post.dto.PublicSeriesArchiveRowProjection
import com.back.boundedContexts.post.dto.PublicSeriesPostItemDto
import com.back.boundedContexts.post.dto.PublicSitemapPostItemDto
import com.back.boundedContexts.post.dto.PublicWikilinkCatalogItemDto
import com.back.standard.dto.post.type1.PostSearchSortType1
import org.springframework.data.domain.Page
import org.springframework.data.domain.Pageable
import java.time.Instant

interface PostRepositoryCustom {
    fun findQPagedByKw(
        kw: String,
        pageable: Pageable,
    ): Page<Post>

    fun findQPagedByKwForAdmin(
        kw: String,
        pageable: Pageable,
        status: String,
    ): Page<Post>

    fun findQPagedByAuthorAndKw(
        author: Member,
        kw: String,
        pageable: Pageable,
    ): Page<Post>

    fun findQPagedByKwAndTag(
        kw: String,
        tag: String,
        pageable: Pageable,
    ): Page<Post>

    fun findQPagedByKw(
        kw: String,
        tag: String,
        series: String,
        pageable: Pageable,
    ): Page<Post>

    fun findSearchHighlightSnippets(
        kw: String,
        postIds: List<Long>,
    ): Map<Long, String>

    fun findPublicSearchFacets(
        kw: String,
        tag: String,
        series: String,
    ): PublicSearchFacetsResBody

    fun findPublicByCursor(
        cursorSortValue: Long?,
        cursorId: Long?,
        limit: Int,
        sort: PostSearchSortType1,
    ): List<Post>

    fun findPublicByTagCursor(
        tag: String,
        cursorSortValue: Long?,
        cursorId: Long?,
        limit: Int,
        sort: PostSearchSortType1,
    ): List<Post>

    fun findPublicByAuthorExceptPost(
        authorId: Long,
        excludePostId: Long?,
        limit: Int,
    ): List<Post>

    fun findPreviousPublicPost(
        createdAt: Instant,
        id: Long,
    ): Post?

    fun findNextPublicPost(
        createdAt: Instant,
        id: Long,
    ): Post?

    fun findPublicDetailById(id: Long): Post?

    fun findPublicDetailContentById(id: Long): PublicPostDetailContentCacheDto?

    fun findPublicSitemapItems(limit: Int): List<PublicSitemapPostItemDto>

    fun findPublicSitemapItemsAfter(
        limit: Int,
        cursorAfterId: Long?,
    ): List<PublicSitemapPostItemDto>

    fun findPublicWikilinkCatalogItems(limit: Int): List<PublicWikilinkCatalogItemDto>

    fun findPublicBacklinkCandidates(
        targetPostId: Long,
        limit: Int,
    ): List<PublicBacklinkCandidateProjection>

    fun findPublicBacklinkCandidatesPage(
        targetPostId: Long,
        targetTitle: String,
        cursorCreatedAt: Instant?,
        cursorId: Long?,
        limit: Int,
        maxScanChars: Int,
    ): List<PublicBacklinkCandidateProjection>

    fun findInteractionReadStateById(id: Long): PostInteractionReadStateDto?

    fun updateHitCount(
        targetPost: Post,
        hitCount: Int,
        hitCountAttr: PostAttr?,
    )

    fun updateHitCountById(
        postId: Long,
        hitCount: Int,
    )

    fun updateLikesCount(
        targetPost: Post,
        likesCount: Int,
        likesCountAttr: PostAttr?,
    )

    fun updateLikesCountById(
        postId: Long,
        likesCount: Int,
    )

    fun lockByIdForUpdate(postId: Long)

    fun findTempDraftsByAuthor(
        authorId: Long,
        limit: Int,
    ): List<Post>

    fun findDueScheduledDraftIds(
        now: Instant,
        limit: Int,
    ): List<Long>

    fun findPublishedSeriesPosts(
        seriesName: String,
        limit: Int,
    ): List<PublicSeriesPostItemDto>

    fun findPublicSeriesArchiveRows(): List<PublicSeriesArchiveRowProjection>

    fun findPublicSeriesPostTags(): Map<Long, List<String>>

    fun findDistinctSeriesNamesByAuthor(
        authorId: Long,
        limit: Int,
    ): List<String>
}
