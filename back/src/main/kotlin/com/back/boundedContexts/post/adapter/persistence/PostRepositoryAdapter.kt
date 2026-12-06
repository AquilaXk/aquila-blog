package com.back.boundedContexts.post.adapter.persistence

import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.post.application.port.output.PostImageReferenceRepositoryPort
import com.back.boundedContexts.post.application.port.output.PostRepositoryPort
import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.domain.PostAttr
import com.back.boundedContexts.post.dto.AdmDeletedPostDto
import com.back.boundedContexts.post.dto.AdmDeletedPostSnapshotDto
import com.back.boundedContexts.post.dto.AdmPostFacetCounts
import com.back.boundedContexts.post.dto.PostImageMetadataDto
import com.back.boundedContexts.post.dto.PostInteractionReadStateDto
import com.back.boundedContexts.post.dto.PublicBacklinkCandidateProjection
import com.back.boundedContexts.post.dto.PublicPostDetailContentCacheDto
import com.back.boundedContexts.post.dto.PublicSearchFacetsResBody
import com.back.boundedContexts.post.dto.PublicSeriesArchiveRowProjection
import com.back.boundedContexts.post.dto.PublicSeriesPostItemDto
import com.back.boundedContexts.post.dto.PublicSitemapPostItemDto
import com.back.boundedContexts.post.dto.PublicWikilinkCatalogItemDto
import org.hibernate.Hibernate
import org.springframework.data.domain.PageRequest
import org.springframework.data.domain.Sort
import org.springframework.stereotype.Component
import org.springframework.transaction.annotation.Transactional
import java.time.Instant
import java.util.Optional

@Component
class PostRepositoryAdapter(
    private val postRepository: PostRepository,
    private val postDeletedQueryRepository: PostDeletedQueryRepository,
    private val postImageReferenceRepository: PostImageReferenceRepositoryPort,
) : PostRepositoryPort {
    override fun count(): Long = postRepository.count()

    override fun getAdminPostFacetCounts(): AdmPostFacetCounts = postDeletedQueryRepository.getAdminPostFacetCounts()

    override fun countByAuthor(author: Member): Long = postRepository.countByAuthor(author)

    override fun save(post: Post): Post = postRepository.save(post)

    override fun saveAndFlush(post: Post): Post = postRepository.saveAndFlush(post)

    override fun flush() = postRepository.flush()

    override fun findById(id: Long): Optional<Post> =
        postRepository.findById(id).also { optional ->
            optional.ifPresent { post ->
                Hibernate.initialize(post.likesCountAttr)
                Hibernate.initialize(post.hitCountAttr)
            }
        }

    override fun findByIdForUpdate(id: Long): Optional<Post> =
        postRepository.findByIdForUpdate(id).also { optional ->
            optional.ifPresent { post ->
                Hibernate.initialize(post.likesCountAttr)
                Hibernate.initialize(post.hitCountAttr)
            }
        }

    override fun findAllByIds(ids: Collection<Long>): List<Post> = postRepository.findAllById(ids)

    override fun existsById(id: Long): Boolean = postRepository.existsById(id)

    override fun findFirstByOrderByIdDesc(): Post? = postRepository.findFirstByOrderByIdDesc()

    override fun existsByAuthorAndTitle(
        author: Member,
        title: String,
    ): Boolean = postRepository.existsByAuthorAndTitle(author, title)

    @Transactional(readOnly = true)
    override fun findQPagedByKw(query: PostRepositoryPort.PagedQuery): PostRepositoryPort.PagedResult<Post> {
        val pageable = query.toPageRequest()
        val page = postRepository.findQPagedByKw(query.kw, pageable)
        return PostRepositoryPort.PagedResult(content = page.content, totalElements = page.totalElements)
    }

    override fun findQPagedByKwForAdmin(query: PostRepositoryPort.PagedQuery): PostRepositoryPort.PagedResult<Post> {
        val pageable = query.toPageRequest()
        val page = postRepository.findQPagedByKwForAdmin(query.kw, pageable, query.adminStatus)
        return PostRepositoryPort.PagedResult(content = page.content, totalElements = page.totalElements)
    }

    override fun findDeletedPagedByKw(query: PostRepositoryPort.DeletedPagedQuery): PostRepositoryPort.PagedResult<AdmDeletedPostDto> {
        val pageable = PageRequest.of(query.zeroBasedPage, query.pageSize)
        val page = postDeletedQueryRepository.findDeletedPagedByKw(query.kw, pageable)
        return PostRepositoryPort.PagedResult(content = page.content, totalElements = page.totalElements)
    }

    override fun findDeletedSnapshotById(id: Long): AdmDeletedPostSnapshotDto? = postDeletedQueryRepository.findDeletedSnapshotById(id)

    override fun findDeletedSnapshotsByIds(ids: Collection<Long>): Map<Long, AdmDeletedPostSnapshotDto> =
        postDeletedQueryRepository.findDeletedSnapshotsByIds(ids)

    override fun softDeleteById(id: Long): Boolean = postDeletedQueryRepository.softDeleteById(id)

    override fun updateDeletedPostSlugById(
        id: Long,
        slug: String,
    ) = postDeletedQueryRepository.updateDeletedPostSlugById(id, slug)

    override fun restoreDeletedById(id: Long): Boolean = postDeletedQueryRepository.restoreDeletedById(id)

    override fun hardDeleteDeletedById(id: Long): Boolean = postDeletedQueryRepository.hardDeleteDeletedById(id)

    override fun findQPagedByAuthorAndKw(
        author: Member,
        query: PostRepositoryPort.PagedQuery,
    ): PostRepositoryPort.PagedResult<Post> {
        val pageable = query.toPageRequest()
        val page = postRepository.findQPagedByAuthorAndKw(author, query.kw, pageable)
        return PostRepositoryPort.PagedResult(content = page.content, totalElements = page.totalElements)
    }

    @Transactional(readOnly = true)
    override fun findQPagedByKwAndTag(query: PostRepositoryPort.TaggedPagedQuery): PostRepositoryPort.PagedResult<Post> {
        val pageable = query.toPageRequest()
        val page = postRepository.findQPagedByKwAndTag(query.kw, query.tag, pageable)
        return PostRepositoryPort.PagedResult(content = page.content, totalElements = page.totalElements)
    }

    @Transactional(readOnly = true)
    override fun findQPagedByKwAndFacets(query: PostRepositoryPort.FacetedPagedQuery): PostRepositoryPort.PagedResult<Post> {
        val pageable = query.toPageRequest()
        val page = postRepository.findQPagedByKw(query.kw, query.tag, query.series, pageable)
        return PostRepositoryPort.PagedResult(content = page.content, totalElements = page.totalElements)
    }

    @Transactional(readOnly = true)
    override fun findSearchHighlightSnippets(
        kw: String,
        postIds: List<Long>,
    ): Map<Long, String> = postRepository.findSearchHighlightSnippets(kw, postIds)

    @Transactional(readOnly = true)
    override fun findPublicSearchFacets(
        kw: String,
        tag: String,
        series: String,
    ): PublicSearchFacetsResBody = postRepository.findPublicSearchFacets(kw, tag, series)

    override fun findPublicByCursor(query: PostRepositoryPort.CursorQuery): List<Post> =
        postRepository.findPublicByCursor(
            query.cursorSortValue,
            query.cursorId,
            query.limit,
            query.sort,
        )

    override fun findPublicByTagCursor(query: PostRepositoryPort.TaggedCursorQuery): List<Post> =
        postRepository.findPublicByTagCursor(
            query.tag,
            query.cursorSortValue,
            query.cursorId,
            query.limit,
            query.sort,
        )

    override fun findPublicByAuthorExceptPost(query: PostRepositoryPort.RelatedAuthorQuery): List<Post> =
        postRepository.findPublicByAuthorExceptPost(
            query.authorId,
            query.excludePostId,
            query.limit,
        )

    override fun findPreviousPublicPost(
        createdAt: Instant,
        id: Long,
    ): Post? = postRepository.findPreviousPublicPost(createdAt, id)

    override fun findNextPublicPost(
        createdAt: Instant,
        id: Long,
    ): Post? = postRepository.findNextPublicPost(createdAt, id)

    override fun findPublicDetailById(id: Long): Post? = postRepository.findPublicDetailById(id)

    override fun isPublicDetailReadable(id: Long): Boolean = postRepository.existsByIdAndPublishedTrue(id)

    override fun findPublicDetailContentById(id: Long): PublicPostDetailContentCacheDto? = postRepository.findPublicDetailContentById(id)

    override fun findPublicSitemapItems(): List<PublicSitemapPostItemDto> = postRepository.findPublicSitemapItems(10_000)

    override fun findPublicSitemapItems(limit: Int): List<PublicSitemapPostItemDto> = postRepository.findPublicSitemapItems(limit)

    override fun findPublicSitemapItemsAfter(
        limit: Int,
        cursorAfterId: Long?,
    ): List<PublicSitemapPostItemDto> = postRepository.findPublicSitemapItemsAfter(limit, cursorAfterId)

    override fun findPublicWikilinkCatalogItems(limit: Int): List<PublicWikilinkCatalogItemDto> =
        postRepository.findPublicWikilinkCatalogItems(limit)

    override fun findPublicBacklinkCandidates(
        targetPostId: Long,
        limit: Int,
    ): List<PublicBacklinkCandidateProjection> = postRepository.findPublicBacklinkCandidates(targetPostId, limit)

    override fun findPublicBacklinkCandidatesPage(
        targetPostId: Long,
        targetTitle: String,
        cursorCreatedAt: Instant?,
        cursorId: Long?,
        limit: Int,
        maxScanChars: Int,
    ): List<PublicBacklinkCandidateProjection> =
        postRepository.findPublicBacklinkCandidatesPage(
            targetPostId = targetPostId,
            targetTitle = targetTitle,
            cursorCreatedAt = cursorCreatedAt,
            cursorId = cursorId,
            limit = limit,
            maxScanChars = maxScanChars,
        )

    override fun findInteractionReadStateById(id: Long): PostInteractionReadStateDto? = postRepository.findInteractionReadStateById(id)

    override fun existsImageReference(
        postId: Long,
        objectKey: String,
    ): Boolean = postImageReferenceRepository.existsByPostIdAndObjectKey(postId, objectKey)

    override fun existsImageReferenceByObjectKey(objectKey: String): Boolean = postImageReferenceRepository.existsByObjectKey(objectKey)

    override fun findFirstReferencingPostId(objectKey: String): Long? = postImageReferenceRepository.findFirstReferencingPostId(objectKey)

    override fun findImageReferencesByObjectKeys(objectKeys: Collection<String>) =
        postImageReferenceRepository.findImageReferencesByObjectKeys(objectKeys)

    override fun existsPublicPostReferencingImage(objectKey: String): Boolean =
        postImageReferenceRepository.existsPublicPostByObjectKey(objectKey)

    override fun syncImageReferences(
        postId: Long,
        objectKeys: Collection<String>,
    ) = postImageReferenceRepository.replacePostImageReferences(postId, objectKeys)

    override fun deleteImageReferencesByPostId(postId: Long) = postImageReferenceRepository.deletePostImageReferences(postId)

    override fun updateHitCount(
        post: Post,
        hitCount: Int,
        hitCountAttr: PostAttr?,
    ) = postRepository.updateHitCount(post, hitCount, hitCountAttr)

    override fun updateHitCountById(
        postId: Long,
        hitCount: Int,
    ) = postRepository.updateHitCountById(postId, hitCount)

    override fun updateLikesCount(
        post: Post,
        likesCount: Int,
        likesCountAttr: PostAttr?,
    ) = postRepository.updateLikesCount(post, likesCount, likesCountAttr)

    override fun updateLikesCountById(
        postId: Long,
        likesCount: Int,
    ) = postRepository.updateLikesCountById(postId, likesCount)

    override fun lockByIdForUpdate(postId: Long) = postRepository.lockByIdForUpdate(postId)

    override fun findTempDraftsByAuthor(
        authorId: Long,
        limit: Int,
    ): List<Post> = postRepository.findTempDraftsByAuthor(authorId, limit)

    override fun findDueScheduledDraftIds(
        now: Instant,
        limit: Int,
    ): List<Long> = postRepository.findDueScheduledDraftIds(now, limit)

    override fun findPublishedSeriesPosts(
        seriesName: String,
        limit: Int,
    ): List<PublicSeriesPostItemDto> = postRepository.findPublishedSeriesPosts(seriesName, limit)

    override fun findPublicSeriesArchiveRows(): List<PublicSeriesArchiveRowProjection> = postRepository.findPublicSeriesArchiveRows()

    override fun findPublicSeriesPostTags(): Map<Long, List<String>> = postRepository.findPublicSeriesPostTags()

    override fun findDistinctSeriesNamesByAuthor(
        authorId: Long,
        limit: Int,
    ): List<String> = postRepository.findDistinctSeriesNamesByAuthor(authorId, limit)

    override fun findImageMetadataByPostId(
        postId: Long,
        thumbnailUrlOrKey: String?,
    ): Map<String, PostImageMetadataDto> = postImageReferenceRepository.findImageMetadataByPostId(postId, thumbnailUrlOrKey)

    private fun PostRepositoryPort.PagedQuery.toPageRequest(): PageRequest =
        PageRequest.of(
            zeroBasedPage,
            pageSize,
            Sort.by(if (sortAscending) Sort.Direction.ASC else Sort.Direction.DESC, sortProperty),
        )

    private fun PostRepositoryPort.TaggedPagedQuery.toPageRequest(): PageRequest =
        PageRequest.of(
            zeroBasedPage,
            pageSize,
            Sort.by(if (sortAscending) Sort.Direction.ASC else Sort.Direction.DESC, sortProperty),
        )

    private fun PostRepositoryPort.FacetedPagedQuery.toPageRequest(): PageRequest =
        PageRequest.of(
            zeroBasedPage,
            pageSize,
            Sort.by(if (sortAscending) Sort.Direction.ASC else Sort.Direction.DESC, sortProperty),
        )
}
