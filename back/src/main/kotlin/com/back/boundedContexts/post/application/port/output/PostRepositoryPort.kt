package com.back.boundedContexts.post.application.port.output

import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.domain.PostAttr
import com.back.boundedContexts.post.dto.AdmDeletedPostDto
import com.back.boundedContexts.post.dto.AdmDeletedPostSnapshotDto
import com.back.boundedContexts.post.dto.AdmPostFacetCounts
import com.back.boundedContexts.post.dto.PostInteractionReadStateDto
import com.back.boundedContexts.post.dto.PublicBacklinkCandidateProjection
import com.back.boundedContexts.post.dto.PublicPostDetailContentCacheDto
import com.back.boundedContexts.post.dto.PublicSearchFacetsResBody
import com.back.boundedContexts.post.dto.PublicSeriesArchiveRowProjection
import com.back.boundedContexts.post.dto.PublicSeriesPostItemDto
import com.back.boundedContexts.post.dto.PublicSitemapPostItemDto
import com.back.boundedContexts.post.dto.PublicWikilinkCatalogItemDto
import com.back.standard.dto.post.type1.PostSearchSortType1
import java.time.Instant
import java.util.Optional

interface PostRepositoryPort {
    data class PagedQuery(
        val kw: String,
        val zeroBasedPage: Int,
        val pageSize: Int,
        val sortProperty: String,
        val sortAscending: Boolean,
        val adminStatus: String = "all",
    )

    data class TaggedPagedQuery(
        val kw: String,
        val tag: String,
        val zeroBasedPage: Int,
        val pageSize: Int,
        val sortProperty: String,
        val sortAscending: Boolean,
    )

    data class FacetedPagedQuery(
        val kw: String,
        val tag: String,
        val series: String,
        val zeroBasedPage: Int,
        val pageSize: Int,
        val sortProperty: String,
        val sortAscending: Boolean,
    )

    data class DeletedPagedQuery(
        val kw: String,
        val zeroBasedPage: Int,
        val pageSize: Int,
    )

    data class CursorQuery(
        val cursorSortValue: Long?,
        val cursorId: Long?,
        val limit: Int,
        val sort: PostSearchSortType1,
    )

    data class TaggedCursorQuery(
        val tag: String,
        val cursorSortValue: Long?,
        val cursorId: Long?,
        val limit: Int,
        val sort: PostSearchSortType1,
    )

    data class RelatedAuthorQuery(
        val authorId: Long,
        val excludePostId: Long?,
        val limit: Int,
    )

    data class PagedResult<T>(
        val content: List<T>,
        val totalElements: Long,
    )

    fun count(): Long

    fun getAdminPostFacetCounts(): AdmPostFacetCounts

    fun countByAuthor(author: Member): Long

    fun save(post: Post): Post

    fun saveAndFlush(post: Post): Post

    fun flush()

    fun findById(id: Long): Optional<Post>

    fun findByIdForUpdate(id: Long): Optional<Post>

    fun findAllByIds(ids: Collection<Long>): List<Post>

    fun existsById(id: Long): Boolean

    fun findFirstByOrderByIdDesc(): Post?

    fun existsByAuthorAndTitle(
        author: Member,
        title: String,
    ): Boolean

    fun findQPagedByKw(query: PagedQuery): PagedResult<Post>

    fun findQPagedByKwForAdmin(query: PagedQuery): PagedResult<Post>

    fun findDeletedPagedByKw(query: DeletedPagedQuery): PagedResult<AdmDeletedPostDto>

    fun findDeletedSnapshotById(id: Long): AdmDeletedPostSnapshotDto?

    fun findDeletedSnapshotsByIds(ids: Collection<Long>): Map<Long, AdmDeletedPostSnapshotDto> = emptyMap()

    fun softDeleteById(id: Long): Boolean

    fun restoreDeletedById(id: Long): Boolean

    fun hardDeleteDeletedById(id: Long): Boolean

    fun findQPagedByAuthorAndKw(
        author: Member,
        query: PagedQuery,
    ): PagedResult<Post>

    fun findQPagedByKwAndTag(query: TaggedPagedQuery): PagedResult<Post>

    fun findQPagedByKwAndFacets(query: FacetedPagedQuery): PagedResult<Post> =
        if (query.tag.isNotBlank()) {
            findQPagedByKwAndTag(
                TaggedPagedQuery(
                    kw = query.kw,
                    tag = query.tag,
                    zeroBasedPage = query.zeroBasedPage,
                    pageSize = query.pageSize,
                    sortProperty = query.sortProperty,
                    sortAscending = query.sortAscending,
                ),
            )
        } else {
            findQPagedByKw(
                PagedQuery(
                    kw = query.kw,
                    zeroBasedPage = query.zeroBasedPage,
                    pageSize = query.pageSize,
                    sortProperty = query.sortProperty,
                    sortAscending = query.sortAscending,
                ),
            )
        }

    fun findSearchHighlightSnippets(
        kw: String,
        postIds: List<Long>,
    ): Map<Long, String> = emptyMap()

    fun findPublicSearchFacets(
        kw: String,
        tag: String,
        series: String,
    ): PublicSearchFacetsResBody = PublicSearchFacetsResBody()

    fun findPublicByCursor(query: CursorQuery): List<Post>

    fun findPublicByTagCursor(query: TaggedCursorQuery): List<Post>

    fun findPublicByAuthorExceptPost(query: RelatedAuthorQuery): List<Post>

    fun findPreviousPublicPost(
        createdAt: Instant,
        id: Long,
    ): Post?

    fun findNextPublicPost(
        createdAt: Instant,
        id: Long,
    ): Post?

    fun findPublicDetailById(id: Long): Post?

    fun isPublicDetailReadable(id: Long): Boolean

    fun findPublicDetailContentById(id: Long): PublicPostDetailContentCacheDto?

    fun findPublicSitemapItems(): List<PublicSitemapPostItemDto>

    fun findPublicSitemapItems(limit: Int): List<PublicSitemapPostItemDto>

    fun findPublicSitemapItemsAfter(
        limit: Int,
        cursorAfterId: Long?,
    ): List<PublicSitemapPostItemDto> = findPublicSitemapItems(limit)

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
    ): List<PublicBacklinkCandidateProjection> = emptyList()

    fun findInteractionReadStateById(id: Long): PostInteractionReadStateDto?

    fun existsImageReference(
        postId: Long,
        objectKey: String,
    ): Boolean

    fun existsImageReferenceByObjectKey(objectKey: String): Boolean

    fun findFirstReferencingPostId(objectKey: String): Long?

    fun existsPublicPostReferencingImage(objectKey: String): Boolean

    fun syncImageReferences(
        postId: Long,
        objectKeys: Collection<String>,
    )

    fun deleteImageReferencesByPostId(postId: Long)

    fun updateHitCount(
        post: Post,
        hitCount: Int,
        hitCountAttr: PostAttr?,
    )

    fun updateHitCountById(
        postId: Long,
        hitCount: Int,
    )

    fun updateLikesCount(
        post: Post,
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

    fun findPublicSeriesArchiveRows(): List<PublicSeriesArchiveRowProjection> = emptyList()

    fun findPublicSeriesPostTags(): Map<Long, List<String>> = emptyMap()

    fun findDistinctSeriesNamesByAuthor(
        authorId: Long,
        limit: Int,
    ): List<String>
}
