package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.member.application.port.output.MemberRepositoryPort
import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.post.application.port.input.PostUseCase
import com.back.boundedContexts.post.application.port.output.PostRepositoryPort
import com.back.boundedContexts.post.application.port.output.PostRevisionRepositoryPort
import com.back.boundedContexts.post.application.port.output.PostSlugHistoryRepositoryPort
import com.back.boundedContexts.post.application.port.output.PostWriteRequestIdempotencyRepositoryPort
import com.back.boundedContexts.post.application.port.output.SecureTipPort
import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.dto.AdmDeletedPostDto
import com.back.boundedContexts.post.dto.AdmPostBulkActionResBody
import com.back.boundedContexts.post.dto.AdmPostBulkActionType
import com.back.boundedContexts.post.dto.AdmPostFacetCounts
import com.back.boundedContexts.post.dto.PostImageMetadataDto
import com.back.boundedContexts.post.dto.PostInteractionReadStateDto
import com.back.boundedContexts.post.dto.PostRevisionSnapshotDto
import com.back.boundedContexts.post.dto.PostRevisionSummaryDto
import com.back.boundedContexts.post.dto.PostTempDraftSaveRequest
import com.back.boundedContexts.post.dto.PublicBacklinkCandidateProjection
import com.back.boundedContexts.post.dto.PublicPostDetailContentCacheDto
import com.back.boundedContexts.post.dto.PublicSearchFacetsResBody
import com.back.boundedContexts.post.dto.PublicSeriesArchiveRowProjection
import com.back.boundedContexts.post.dto.PublicSeriesPostItemDto
import com.back.boundedContexts.post.dto.PublicSitemapPostItemDto
import com.back.boundedContexts.post.dto.PublicWikilinkCatalogItemDto
import com.back.boundedContexts.post.dto.TagCountDto
import com.back.boundedContexts.post.model.PostSummaryMode
import com.back.global.exception.application.AppException
import com.back.global.exception.application.ErrorCode
import com.back.global.storage.application.UploadedFileRetentionService
import com.back.global.task.application.TaskFacade
import com.back.standard.dto.page.PagedResult
import com.back.standard.dto.post.type1.PostSearchSortType1
import com.back.standard.extensions.getOrThrow
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Service
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.annotation.Transactional
import tools.jackson.databind.ObjectMapper
import java.time.Clock
import java.time.Instant
import kotlin.jvm.optionals.getOrNull

/**
 * 참조 구현: TryGhost/Ghost (MIT) & payloadcms/payload (MIT)
 * 임시초안 No-op 쓰기 최적화 및 게시글 생명주기 관리.
 */
@Service
class PostApplicationService(
    private val postRepository: PostRepositoryPort,
    private val postWriteRequestIdempotencyRepository: PostWriteRequestIdempotencyRepositoryPort,
    private val memberRepository: MemberRepositoryPort,
    private val secureTipPort: SecureTipPort,
    private val uploadedFileRetentionService: UploadedFileRetentionService,
    private val taskFacade: TaskFacade,
    private val objectMapper: ObjectMapper,
    private val postHydrationService: PostHydrationService,
    private val postCounterService: PostCounterService,
    private val postTagIndexService: PostTagIndexService,
    private val postTempDraftService: PostTempDraftService,
    private val postHitSideEffectQueue: PostHitSideEffectQueue,
    private val postReadCacheInvalidator: PostReadCacheInvalidator? = null,
    private val postRevisionRepository: PostRevisionRepositoryPort? = null,
    private val clock: Clock = Clock.systemUTC(),
    private val postSlugHistoryRepository: PostSlugHistoryRepositoryPort? = null,
    private val transactionManager: PlatformTransactionManager? = null,
) : PostUseCase {
    private val logger = LoggerFactory.getLogger(PostApplicationService::class.java)
    private val summaryWritePolicy = PostSummaryWritePolicy()
    private val slugAssignmentSupport = PostSlugAssignmentSupport(postSlugHistoryRepository)
    private val sideEffectDispatcher =
        PostWriteSideEffectDispatcher(
            taskFacade = taskFacade,
            objectMapper = objectMapper,
            postReadCacheInvalidator = postReadCacheInvalidator,
            logger = logger,
        )
    private val revisionApplicationService =
        PostRevisionApplicationService(
            postRepository = postRepository,
            postHydrationService = postHydrationService,
            postTagIndexService = postTagIndexService,
            postRevisionRepository = postRevisionRepository,
            summaryWritePolicy = summaryWritePolicy,
            sideEffectDispatcher = sideEffectDispatcher,
            logger = logger,
        )
    private val deletedLifecycleApplicationService =
        PostDeletedLifecycleApplicationService(
            postRepository = postRepository,
            uploadedFileRetentionService = uploadedFileRetentionService,
            postHydrationService = postHydrationService,
            postCounterService = postCounterService,
            postTagIndexService = postTagIndexService,
            postTempDraftService = postTempDraftService,
            postRevisionRepository = postRevisionRepository,
            sideEffectDispatcher = sideEffectDispatcher,
            clock = clock,
            logger = logger,
            postSlugHistoryRepository = postSlugHistoryRepository,
        )
    private val adminBulkApplicationService =
        PostAdminBulkApplicationService(
            postRepository = postRepository,
            taskFacade = taskFacade,
            objectMapper = objectMapper,
            postHydrationService = postHydrationService,
            postTagIndexService = postTagIndexService,
            postTempDraftService = postTempDraftService,
            deletedLifecycleService = deletedLifecycleApplicationService,
            sideEffectDispatcher = sideEffectDispatcher,
            postReadCacheInvalidator = postReadCacheInvalidator,
            clock = clock,
            postSlugHistoryRepository = postSlugHistoryRepository,
            publishTempDraft = { actor, targetPost, targetPublished, targetListed ->
                modify(
                    actor = actor,
                    post = targetPost,
                    title = targetPost.title,
                    content = targetPost.content,
                    published = targetPublished,
                    listed = targetListed,
                    expectedVersion = targetPost.version ?: 0L,
                    contentHtml = null,
                    summary = null,
                    summaryMode = null,
                    scheduledAt = null,
                    seriesName = targetPost.seriesName,
                    seriesOrder = targetPost.seriesOrder,
                    canonicalUrl = targetPost.canonicalUrl,
                    updatePublishingMetadata = true,
                )
            },
        )

    private val mutationSupport =
        PostMutationSupport(
            postRepository = postRepository,
            postWriteRequestIdempotencyRepository = postWriteRequestIdempotencyRepository,
            memberRepository = memberRepository,
            postHydrationService = postHydrationService,
            postCounterService = postCounterService,
            postTagIndexService = postTagIndexService,
            postTempDraftService = postTempDraftService,
            summaryWritePolicy = summaryWritePolicy,
            slugAssignmentSupport = slugAssignmentSupport,
            revisionApplicationService = revisionApplicationService,
            sideEffectDispatcher = sideEffectDispatcher,
            clock = clock,
            transactionManager = transactionManager,
            logger = logger,
            hydratePost = ::hydratePost,
            findHydratedById = ::findById,
        )

    override fun count(): Long = postRepository.count()

    @Transactional(readOnly = true)
    override fun getAdminPostFacetCounts(): AdmPostFacetCounts = postRepository.getAdminPostFacetCounts()

    override fun randomSecureTip(): String = secureTipPort.randomSecureTip()

    override fun write(
        author: Member,
        title: String,
        content: String,
        published: Boolean,
        listed: Boolean,
        idempotencyKey: String?,
        contentHtml: String?,
        summary: String?,
        summaryMode: PostSummaryMode,
        scheduledAt: Instant?,
        seriesName: String?,
        seriesOrder: Int?,
        canonicalUrl: String?,
        slug: String?,
    ): Post =
        mutationSupport.write(
            author = author,
            title = title,
            content = content,
            published = published,
            listed = listed,
            idempotencyKey = idempotencyKey,
            contentHtml = contentHtml,
            summary = summary,
            summaryMode = summaryMode,
            scheduledAt = scheduledAt,
            seriesName = seriesName,
            seriesOrder = seriesOrder,
            canonicalUrl = canonicalUrl,
            slug = slug,
        )

    @Transactional(readOnly = true)
    override fun findById(id: Long): Post? = postRepository.findById(id).getOrNull()?.let(::hydratePost)

    @Transactional
    override fun findByIdForUpdate(id: Long): Post? = postRepository.findByIdForUpdate(id).getOrNull()?.let(::hydratePost)

    @Transactional(readOnly = true)
    override fun findPublicDetailById(id: Long): Post? = postRepository.findPublicDetailById(id)?.let(::hydratePost)

    override fun findPublicDetailContentById(id: Long): PublicPostDetailContentCacheDto? = postRepository.findPublicDetailContentById(id)

    @Transactional(readOnly = true)
    override fun findInteractionReadStateById(id: Long): PostInteractionReadStateDto? = postRepository.findInteractionReadStateById(id)

    override fun isPublicDetailReadable(id: Long): Boolean = postRepository.isPublicDetailReadable(id)

    override fun findLatest(): Post? = postRepository.findFirstByOrderByIdDesc()

    override fun modifyById(
        actor: Member,
        id: Long,
        title: String,
        content: String,
        published: Boolean?,
        listed: Boolean?,
        expectedVersion: Long,
        contentHtml: String?,
        summary: String?,
        summaryMode: PostSummaryMode?,
        scheduledAt: Instant?,
        seriesName: String?,
        seriesOrder: Int?,
        canonicalUrl: String?,
        updatePublishingMetadata: Boolean,
        slug: String?,
    ): Post =
        PostSlugConflictRetry.executeInTransactionWithRetry(transactionManager, logger, "modify") {
            val post = postRepository.findById(id).getOrNull().getOrThrow()
            modifyInternal(
                actor = actor,
                post = post,
                title = title,
                content = content,
                published = published,
                listed = listed,
                expectedVersion = expectedVersion,
                contentHtml = contentHtml,
                summary = summary,
                summaryMode = summaryMode,
                scheduledAt = scheduledAt,
                seriesName = seriesName,
                seriesOrder = seriesOrder,
                canonicalUrl = canonicalUrl,
                updatePublishingMetadata = updatePublishingMetadata,
                slug = slug,
            )
            post
        }

    @Transactional
    override fun modify(
        actor: Member,
        post: Post,
        title: String,
        content: String,
        published: Boolean?,
        listed: Boolean?,
        expectedVersion: Long,
        contentHtml: String?,
        summary: String?,
        summaryMode: PostSummaryMode?,
        scheduledAt: Instant?,
        seriesName: String?,
        seriesOrder: Int?,
        canonicalUrl: String?,
        updatePublishingMetadata: Boolean,
        slug: String?,
    ) = modifyInternal(
        actor = actor,
        post = post,
        title = title,
        content = content,
        published = published,
        listed = listed,
        expectedVersion = expectedVersion,
        contentHtml = contentHtml,
        summary = summary,
        summaryMode = summaryMode,
        scheduledAt = scheduledAt,
        seriesName = seriesName,
        seriesOrder = seriesOrder,
        canonicalUrl = canonicalUrl,
        updatePublishingMetadata = updatePublishingMetadata,
        slug = slug,
    )

    private fun modifyInternal(
        actor: Member,
        post: Post,
        title: String,
        content: String,
        published: Boolean?,
        listed: Boolean?,
        expectedVersion: Long,
        contentHtml: String?,
        summary: String?,
        summaryMode: PostSummaryMode?,
        scheduledAt: Instant?,
        seriesName: String?,
        seriesOrder: Int?,
        canonicalUrl: String?,
        updatePublishingMetadata: Boolean,
        slug: String?,
    ) = mutationSupport.modifyInternal(
        actor = actor,
        post = post,
        title = title,
        content = content,
        published = published,
        listed = listed,
        expectedVersion = expectedVersion,
        contentHtml = contentHtml,
        summary = summary,
        summaryMode = summaryMode,
        scheduledAt = scheduledAt,
        seriesName = seriesName,
        seriesOrder = seriesOrder,
        canonicalUrl = canonicalUrl,
        updatePublishingMetadata = updatePublishingMetadata,
        slug = slug,
    )

    @Transactional
    override fun deleteById(
        id: Long,
        actor: Member,
    ) = deletedLifecycleApplicationService.deleteById(id, actor)

    @Transactional
    override fun delete(
        post: Post,
        actor: Member,
    ) = deletedLifecycleApplicationService.delete(post, actor)

    @Transactional
    override fun incrementHit(post: Post) {
        postCounterService.incrementHit(post)
        postHitSideEffectQueue.enqueue(post.id)
        sideEffectDispatcher.invalidatePublicDetailCountersAfterCommit(post.id, "hit")
    }

    @Transactional
    override fun incrementHit(postId: Long): Int {
        val hitCount = postCounterService.incrementHit(postId)
        postHitSideEffectQueue.enqueue(postId)
        sideEffectDispatcher.invalidatePublicDetailCountersAfterCommit(postId, "hit")
        return hitCount
    }

    @Transactional
    override fun incrementLike(post: Post) {
        postCounterService.incrementLike(post)
        postHitSideEffectQueue.enqueue(post.id, "like")
        sideEffectDispatcher.invalidatePublicDetailCountersAfterCommit(post.id, "like")
    }

    @Transactional
    override fun incrementLike(postId: Long): Int {
        val likesCount = postCounterService.incrementLike(postId)
        postHitSideEffectQueue.enqueue(postId, "like")
        sideEffectDispatcher.invalidatePublicDetailCountersAfterCommit(postId, "like")
        return likesCount
    }

    @Transactional
    override fun decrementLike(post: Post) {
        postCounterService.decrementLike(post)
        postHitSideEffectQueue.enqueue(post.id, "unlike")
        sideEffectDispatcher.invalidatePublicDetailCountersAfterCommit(post.id, "unlike")
    }

    @Transactional
    override fun decrementLike(postId: Long): Int {
        val likesCount = postCounterService.decrementLike(postId)
        postHitSideEffectQueue.enqueue(postId, "unlike")
        sideEffectDispatcher.invalidatePublicDetailCountersAfterCommit(postId, "unlike")
        return likesCount
    }

    @Transactional
    override fun likePost(
        postId: Long,
        memberId: Long,
    ): Int {
        postCounterService.likePostByMember(postId, memberId)?.let { updated ->
            postHitSideEffectQueue.enqueue(postId, "like")
            sideEffectDispatcher.invalidatePublicDetailCountersAfterCommit(postId, "like")
            return updated
        }
        return (postRepository.findInteractionReadStateById(postId)?.likesCount ?: 0).coerceAtLeast(0)
    }

    @Transactional
    override fun unlikePost(
        postId: Long,
        memberId: Long,
    ): Int {
        postCounterService.unlikePostByMember(postId, memberId)?.let { updated ->
            postHitSideEffectQueue.enqueue(postId, "unlike")
            sideEffectDispatcher.invalidatePublicDetailCountersAfterCommit(postId, "unlike")
            return updated
        }
        return (postRepository.findInteractionReadStateById(postId)?.likesCount ?: 0).coerceAtLeast(0)
    }

    override fun findPagedByKw(
        kw: String,
        sort: PostSearchSortType1,
        page: Int,
        pageSize: Int,
    ): PagedResult<Post> = findPagedByKw(kw = kw, tag = "", series = "", sort = sort, page = page, pageSize = pageSize)

    override fun findPagedByKw(
        kw: String,
        tag: String,
        series: String,
        sort: PostSearchSortType1,
        page: Int,
        pageSize: Int,
    ): PagedResult<Post> {
        val normalizedKw = kw.trim()
        val normalizedTag = tag.trim()
        val normalizedSeries = series.trim()
        val safePage = page.coerceAtLeast(1)
        val safePageSize = pageSize.coerceIn(1, 100)

        if (normalizedTag.isBlank() && normalizedSeries.isBlank()) {
            return findAndHydratePagedPosts(safePage, safePageSize) {
                postRepository.findQPagedByKw(
                    PostRepositoryPort.PagedQuery(
                        kw = normalizedKw,
                        zeroBasedPage = safePage - 1,
                        pageSize = safePageSize,
                        sortProperty = sort.property,
                        sortAscending = sort.isAsc,
                    ),
                )
            }
        }

        return findAndHydratePagedPosts(safePage, safePageSize) {
            postRepository.findQPagedByKwAndFacets(
                PostRepositoryPort.FacetedPagedQuery(
                    kw = normalizedKw,
                    tag = normalizedTag,
                    series = normalizedSeries,
                    zeroBasedPage = safePage - 1,
                    pageSize = safePageSize,
                    sortProperty = sort.property,
                    sortAscending = sort.isAsc,
                ),
            )
        }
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

    @Transactional(readOnly = true)
    override fun findPagedByKwForAdmin(
        kw: String,
        sort: PostSearchSortType1,
        page: Int,
        pageSize: Int,
        status: String,
    ): PagedResult<Post> =
        findAndHydratePagedPosts(page, pageSize) {
            postRepository.findQPagedByKwForAdmin(
                PostRepositoryPort.PagedQuery(
                    kw = kw,
                    zeroBasedPage = page - 1,
                    pageSize = pageSize,
                    sortProperty = sort.property,
                    sortAscending = sort.isAsc,
                    adminStatus = status,
                ),
            )
        }

    @Transactional(readOnly = true)
    override fun findDeletedPagedByKwForAdmin(
        kw: String,
        page: Int,
        pageSize: Int,
    ): PagedResult<AdmDeletedPostDto> = deletedLifecycleApplicationService.findDeletedPagedByKwForAdmin(kw, page, pageSize)

    override fun restoreDeletedByIdForAdmin(id: Long): Post =
        PostSlugConflictRetry.executeInTransactionWithRetry(transactionManager, logger, "restore") {
            deletedLifecycleApplicationService.restoreDeletedByIdForAdmin(id)
        }

    @Transactional
    override fun hardDeleteDeletedByIdForAdmin(id: Long) = deletedLifecycleApplicationService.hardDeleteDeletedByIdForAdmin(id)

    @Transactional(readOnly = true)
    override fun findPagedByAuthor(
        author: Member,
        kw: String,
        sort: PostSearchSortType1,
        page: Int,
        pageSize: Int,
    ): PagedResult<Post> =
        findAndHydratePagedPosts(page, pageSize) {
            postRepository.findQPagedByAuthorAndKw(
                author,
                PostRepositoryPort.PagedQuery(
                    kw = kw,
                    zeroBasedPage = page - 1,
                    pageSize = pageSize,
                    sortProperty = sort.property,
                    sortAscending = sort.isAsc,
                ),
            )
        }

    override fun findPagedByKwAndTag(
        kw: String,
        tag: String,
        sort: PostSearchSortType1,
        page: Int,
        pageSize: Int,
    ): PagedResult<Post> =
        findAndHydratePagedPosts(page, pageSize) {
            postRepository.findQPagedByKwAndTag(
                PostRepositoryPort.TaggedPagedQuery(
                    kw = kw,
                    tag = tag,
                    zeroBasedPage = page - 1,
                    pageSize = pageSize,
                    sortProperty = sort.property,
                    sortAscending = sort.isAsc,
                ),
            )
        }

    override fun findPublicByCursor(
        cursorSortValue: Long?,
        cursorId: Long?,
        limit: Int,
        sort: PostSearchSortType1,
    ): List<Post> =
        findAndHydratePublicCursorPosts {
            postRepository.findPublicByCursor(
                PostRepositoryPort.CursorQuery(
                    cursorSortValue = cursorSortValue,
                    cursorId = cursorId,
                    limit = limit,
                    sort = sort,
                ),
            )
        }

    override fun findPublicByTagCursor(
        tag: String,
        cursorSortValue: Long?,
        cursorId: Long?,
        limit: Int,
        sort: PostSearchSortType1,
    ): List<Post> =
        findAndHydratePublicCursorPosts {
            postRepository.findPublicByTagCursor(
                PostRepositoryPort.TaggedCursorQuery(
                    tag = tag,
                    cursorSortValue = cursorSortValue,
                    cursorId = cursorId,
                    limit = limit,
                    sort = sort,
                ),
            )
        }

    override fun findPublicByAuthorExceptPost(
        authorId: Long,
        excludePostId: Long?,
        limit: Int,
    ): List<Post> {
        val safeAuthorId = authorId.coerceAtLeast(0L)
        if (safeAuthorId <= 0L) return emptyList()
        val safeExcludePostId = excludePostId?.takeIf { it > 0L }
        val safeLimit = limit.coerceIn(1, 12)
        return findAndHydratePublicCursorPosts {
            postRepository.findPublicByAuthorExceptPost(
                PostRepositoryPort.RelatedAuthorQuery(
                    authorId = safeAuthorId,
                    excludePostId = safeExcludePostId,
                    limit = safeLimit,
                ),
            )
        }
    }

    override fun getPublicTagCounts(): List<TagCountDto> = postTagIndexService.getPublicTagCounts()

    override fun findAdjacentPublicPosts(
        createdAt: Instant,
        id: Long,
    ): Pair<Post?, Post?> {
        val prevPost = postRepository.findPreviousPublicPost(createdAt, id)
        val nextPost = postRepository.findNextPublicPost(createdAt, id)
        findAndHydratePublicCursorPosts { listOfNotNull(prevPost, nextPost) }
        return prevPost to nextPost
    }

    override fun findTemp(author: Member): Post? = postTempDraftService.findTemp(author)

    override fun saveTempDraft(
        actor: Member,
        postId: Long,
        request: PostTempDraftSaveRequest,
    ): Post = mutationSupport.saveTempDraft(actor, postId, request)

    @Transactional
    override fun getOrCreateTemp(author: Member): Pair<Post, Boolean> =
        postTempDraftService.getOrCreateTemp(author).also { (post, created) ->
            if (created) {
                invalidateTempDraftListAfterCommit(post.id, "temp-draft-create")
            }
        }

    @Transactional(readOnly = true)
    override fun isTempDraft(post: Post): Boolean = postTempDraftService.isTempDraft(post)

    @Transactional(readOnly = true)
    override fun resolveTempDraftPostIds(posts: List<Post>): Set<Long> = postTempDraftService.resolveTempDraftPostIds(posts)

    @Transactional(readOnly = true)
    override fun listTempDrafts(author: Member): List<Post> =
        findAndHydratePublicCursorPosts { postTempDraftService.listTempDrafts(author) }

    @Transactional
    override fun createNewTempDraft(author: Member): Post =
        postTempDraftService.createNewTempDraft(author).also { post ->
            hydratePost(post)
            invalidateTempDraftListAfterCommit(post.id, "temp-draft-create-new")
        }

    private fun invalidateTempDraftListAfterCommit(
        postId: Long,
        evictReason: String,
    ) {
        val invalidator = postReadCacheInvalidator ?: return
        val request =
            PostReadCacheInvalidationRequest(
                postId = postId,
                beforeTags = emptyList(),
                afterTags = emptyList(),
                scope = PostReadCacheInvalidationScope.AdminPostListOnly,
                evictReason = evictReason,
            )
        sideEffectDispatcher.scheduleCacheInvalidationAfterCommit(postId) {
            invalidator.invalidate(request)
        }
    }

    @Transactional
    override fun deleteTempDraft(
        author: Member,
        postId: Long,
    ) {
        val post =
            postRepository.findByIdForUpdate(postId).orElse(null)
                ?: throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
        if (post.deletedAt != null) {
            throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
        }
        post.checkActorCanModify(author)
        if (!postTempDraftService.isTempDraft(post) || post.published) {
            throw AppException(ErrorCode.BAD_REQUEST, "임시저장 상태의 글만 삭제할 수 있습니다.")
        }
        delete(post, author)
    }

    @Transactional(readOnly = true)
    override fun listSeriesNames(author: Member): List<String> = postRepository.findDistinctSeriesNamesByAuthor(author.id, 100)

    @Transactional(readOnly = true)
    override fun findPublishedSeriesPosts(seriesName: String): List<PublicSeriesPostItemDto> =
        postRepository.findPublishedSeriesPosts(seriesName, 100)

    @Transactional(readOnly = true)
    override fun findPublicSeriesArchiveRows(): List<PublicSeriesArchiveRowProjection> = postRepository.findPublicSeriesArchiveRows()

    @Transactional(readOnly = true)
    override fun findPublicSeriesPostTags(): Map<Long, List<String>> = postRepository.findPublicSeriesPostTags()

    override fun bulkActionForAdmin(
        actor: Member,
        ids: List<Long>,
        action: AdmPostBulkActionType,
    ): AdmPostBulkActionResBody =
        PostSlugConflictRetry.executeInTransactionWithRetry(transactionManager, logger, "bulk-${action.name.lowercase()}") {
            adminBulkApplicationService.bulkActionForAdmin(actor, ids, action)
        }

    private fun findAndHydratePagedPosts(
        page: Int,
        pageSize: Int,
        loader: () -> PostRepositoryPort.PagedResult<Post>,
    ): PagedResult<Post> {
        val pageResult = loader()
        postHydrationService.hydratePostAttrs(pageResult.content)
        postHydrationService.hydrateMembersPublishedProfileWorkspaces(pageResult.content.map { it.author })
        return PagedResult(
            content = pageResult.content,
            page = page,
            pageSize = pageSize,
            totalElements = pageResult.totalElements,
        )
    }

    private fun hydratePost(post: Post): Post =
        post.apply {
            postHydrationService.hydratePostAttrs(this)
            postHydrationService.hydrateMembersPublishedProfileWorkspaces(listOf(author))
        }

    private fun findAndHydratePublicCursorPosts(loader: () -> List<Post>): List<Post> {
        val posts = loader()
        if (posts.isEmpty()) return posts
        postHydrationService.hydratePostAttrs(posts)
        postHydrationService.hydrateMembersPublishedProfileWorkspaces(posts.map { it.author })
        return posts
    }

    @Transactional(readOnly = true)
    override fun getPublicSitemapItems(limit: Int): List<PublicSitemapPostItemDto> = postRepository.findPublicSitemapItems(limit)

    @Transactional(readOnly = true)
    override fun getPublicSitemapItemsAfter(
        limit: Int,
        cursorAfterId: Long?,
    ): List<PublicSitemapPostItemDto> = postRepository.findPublicSitemapItemsAfter(limit, cursorAfterId)

    @Transactional(readOnly = true)
    override fun getPublicWikilinkCatalogItems(limit: Int): List<PublicWikilinkCatalogItemDto> =
        postRepository.findPublicWikilinkCatalogItems(limit)

    @Transactional(readOnly = true)
    override fun findPublicBacklinkCandidates(
        targetPostId: Long,
        limit: Int,
    ): List<PublicBacklinkCandidateProjection> = postRepository.findPublicBacklinkCandidates(targetPostId, limit)

    @Transactional(readOnly = true)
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

    @Transactional(readOnly = true)
    override fun getPostRevisionsForAdmin(postId: Long): List<PostRevisionSummaryDto> =
        revisionApplicationService.getPostRevisionsForAdmin(postId)

    @Transactional(readOnly = true)
    override fun getPostRevisionSnapshotForAdmin(
        postId: Long,
        revisionId: Long,
    ): PostRevisionSnapshotDto = revisionApplicationService.getPostRevisionSnapshotForAdmin(postId, revisionId)

    @Transactional
    override fun restorePostRevisionForAdmin(
        actor: Member,
        postId: Long,
        revisionId: Long,
    ): Post = revisionApplicationService.restorePostRevisionForAdmin(actor, postId, revisionId, expectedVersion = null)

    @Transactional
    override fun restorePostRevisionForAdmin(
        actor: Member,
        postId: Long,
        revisionId: Long,
        expectedVersion: Long?,
    ): Post = revisionApplicationService.restorePostRevisionForAdmin(actor, postId, revisionId, expectedVersion)

    @Transactional(readOnly = true)
    override fun findImageMetadataByPostId(
        postId: Long,
        thumbnailUrlOrKey: String?,
    ): Map<String, PostImageMetadataDto> = postRepository.findImageMetadataByPostId(postId, thumbnailUrlOrKey)
}
