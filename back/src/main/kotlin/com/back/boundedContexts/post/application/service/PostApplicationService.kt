package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.member.application.port.output.MemberRepositoryPort
import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.member.dto.MemberDto
import com.back.boundedContexts.post.application.port.input.PostUseCase
import com.back.boundedContexts.post.application.port.output.PostRepositoryPort
import com.back.boundedContexts.post.application.port.output.PostRevisionRepositoryPort
import com.back.boundedContexts.post.application.port.output.PostSlugHistoryRepositoryPort
import com.back.boundedContexts.post.application.port.output.PostWriteRequestIdempotencyRepositoryPort
import com.back.boundedContexts.post.application.port.output.SecureTipPort
import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.domain.PostSlugPolicy
import com.back.boundedContexts.post.domain.PostWriteRequestIdempotency
import com.back.boundedContexts.post.dto.AdmDeletedPostDto
import com.back.boundedContexts.post.dto.AdmPostBulkActionResBody
import com.back.boundedContexts.post.dto.AdmPostBulkActionType
import com.back.boundedContexts.post.dto.AdmPostFacetCounts
import com.back.boundedContexts.post.dto.PostDto
import com.back.boundedContexts.post.dto.PostImageMetadataDto
import com.back.boundedContexts.post.dto.PostInteractionReadStateDto
import com.back.boundedContexts.post.dto.PostPreviewExtractor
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
import com.back.boundedContexts.post.event.PostModifiedEvent
import com.back.boundedContexts.post.event.PostWrittenEvent
import com.back.boundedContexts.post.model.PostSummaryMode
import com.back.global.exception.application.AppException
import com.back.global.exception.application.ErrorCode
import com.back.global.security.application.HtmlContentSanitizer
import com.back.global.storage.application.UploadedFileRetentionService
import com.back.global.storage.application.UploadedFileUrlCodec
import com.back.global.task.application.TaskFacade
import com.back.standard.dto.page.PagedResult
import com.back.standard.dto.post.type1.PostSearchSortType1
import com.back.standard.extensions.getOrThrow
import org.slf4j.LoggerFactory
import org.springframework.orm.ObjectOptimisticLockingFailureException
import org.springframework.stereotype.Service
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.annotation.Transactional
import tools.jackson.databind.ObjectMapper
import java.time.Clock
import java.time.Instant
import java.util.UUID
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

    private class WrittenPostResult(
        val post: Post,
        val createdTags: List<String>,
        val currentAttachmentKeys: UploadedFileUrlCodec.PartitionedObjectKeys,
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
        PostSlugConflictRetry.executeInTransactionWithRetry(transactionManager, logger, "write") {
            summaryWritePolicy.validateCreateIntent(summary, summaryMode)
            val explicitBaseSlug = slug?.let(PostSlugPolicy::resolveBaseSlugForExplicitInput)
            val normalizedMetadata =
                PostPublishingMetadataValidator.normalizeAll(
                    published = published,
                    scheduledAt = scheduledAt,
                    existingScheduledAt = null,
                    seriesName = seriesName,
                    seriesOrder = seriesOrder,
                    canonicalUrl = canonicalUrl,
                    now = clock.instant(),
                )
            val persistenceAuthor = author
            val normalizedIdempotencyKey = idempotencyKey?.trim()?.takeIf { it.isNotBlank() }

            if (normalizedIdempotencyKey == null) {
                val written =
                    writeNewPost(
                        persistenceAuthor = persistenceAuthor,
                        title = title,
                        content = content,
                        published = published,
                        listed = listed,
                        contentHtml = contentHtml,
                        summary = summary,
                        summaryMode = summaryMode,
                        normalizedMetadata = normalizedMetadata,
                        explicitBaseSlug = explicitBaseSlug,
                    )
                return@executeInTransactionWithRetry completePostWrite(
                    post = written.post,
                    actor = author,
                    createdTags = written.createdTags,
                    currentAttachmentKeys = written.currentAttachmentKeys,
                    idempotencyKey = null,
                )
            }

            // 같은 작성자의 keyed 요청은 slot 조회 전에 작성자 행을 직렬화한다.
            val lockedAuthor =
                memberRepository
                    .findByIdForUpdate(persistenceAuthor.id)
                    .orElseThrow { AppException(ErrorCode.NOT_FOUND, "회원을 찾을 수 없습니다.") }

            val existingRequest =
                postWriteRequestIdempotencyRepository.findByActorAndRequestKey(
                    lockedAuthor,
                    normalizedIdempotencyKey,
                )

            if (existingRequest?.postId != null) {
                return@executeInTransactionWithRetry findById(existingRequest.postId!!)
                    ?: throw AppException(ErrorCode.POST_CONCURRENT_EDIT, "이전 작성 요청 결과를 확인할 수 없습니다. 다시 시도해주세요.")
            }

            val requestSlot = existingRequest ?: createIdempotencyRequestSlot(lockedAuthor, normalizedIdempotencyKey)

            val written =
                writeNewPost(
                    persistenceAuthor = lockedAuthor,
                    title = title,
                    content = content,
                    published = published,
                    listed = listed,
                    contentHtml = contentHtml,
                    summary = summary,
                    summaryMode = summaryMode,
                    normalizedMetadata = normalizedMetadata,
                    explicitBaseSlug = explicitBaseSlug,
                )

            requestSlot.postId = written.post.id
            postWriteRequestIdempotencyRepository.save(requestSlot)
            completePostWrite(
                post = written.post,
                actor = author,
                createdTags = written.createdTags,
                currentAttachmentKeys = written.currentAttachmentKeys,
                idempotencyKey = normalizedIdempotencyKey,
            )
        }

    private fun completePostWrite(
        post: Post,
        actor: Member,
        createdTags: List<String>,
        currentAttachmentKeys: UploadedFileUrlCodec.PartitionedObjectKeys,
        idempotencyKey: String?,
    ): Post {
        val isPublic = post.published && post.listed
        sideEffectDispatcher.enqueue(
            PostWriteSideEffectCommand(
                postId = post.id,
                previousContent = null,
                currentContent = post.content,
                deletedContent = null,
                beforeTags = emptyList(),
                afterTags = createdTags,
                cacheInvalidationScope =
                    PostReadCacheInvalidationScope.forLifecycle(
                        published = post.published,
                        listed = post.listed,
                        publicScope = PostReadCacheInvalidationScope.PublicPostCreated,
                    ),
                evictReason = if (idempotencyKey == null) "write" else "write-idempotent",
                recommendationAction = PostRecommendationSideEffect.NONE,
                preExtractedCurrentKeys = currentAttachmentKeys,
                seriesNames = if (isPublic) listOfNotNull(post.seriesName) else emptyList(),
                clearSeriesOnPublicWrite = false,
            ),
            PostWrittenEvent(
                UUID.randomUUID(),
                PostDto(post),
                MemberDto(actor),
                emptyList(),
                createdTags,
            ),
        )
        logger.info("post_create_completed postId={} actorId={}", post.id, actor.id)
        return post
    }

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
    ) {
        val currentVersion = post.version ?: 0L
        val wasTempDraft = postTempDraftService.isTempDraft(post)
        if (expectedVersion != currentVersion) {
            throw AppException(ErrorCode.POST_CONCURRENT_EDIT, "다른 세션에서 이미 수정되었습니다. 최신 글을 다시 불러온 뒤 수정해주세요.")
        }
        hydratePost(post)
        val explicitBaseSlug = slug?.let(PostSlugPolicy::resolveBaseSlugForExplicitInput)

        val effectivePublished = published ?: post.published
        val normalizedMetadata =
            if (updatePublishingMetadata) {
                PostPublishingMetadataValidator.normalizeAll(
                    published = effectivePublished,
                    scheduledAt = scheduledAt,
                    existingScheduledAt = post.scheduledAt,
                    seriesName = seriesName,
                    seriesOrder = seriesOrder,
                    canonicalUrl = canonicalUrl,
                    now = clock.instant(),
                )
            } else {
                null
            }

        val previousTitle = post.title
        val previousContent = post.content
        val previousContentHtml = post.contentHtml
        val previousContentHtmlHash = post.contentHtmlHash
        val previousContentHtmlSanitizerPolicyVersion = post.contentHtmlSanitizerPolicyVersion
        val previousContentHtmlTrustState = post.contentHtmlTrustState
        val previousSummaryText = post.summaryText
        val previousSummarySource = post.summarySource
        val previousSeriesName = post.seriesName
        val previousSeriesOrder = post.seriesOrder
        val previousCanonicalUrl = post.canonicalUrl
        val previousSlug = post.slug
        val wasPublic = post.published && post.listed
        val wasPublished = post.published
        val previousTags = postTagIndexService.extractNormalizedTags(previousContent)
        val thumbnail = PostPreviewExtractor.extractThumbnail(content)
        val afterTags: List<String>
        val currentAttachmentKeys: UploadedFileUrlCodec.PartitionedObjectKeys
        val slugChanged: Boolean
        try {
            val contentHtmlTrust = contentHtml?.let(HtmlContentSanitizer::sanitizeForPersistence)
            if (contentHtmlTrust == null) {
                post.modify(
                    title = title,
                    content = content,
                    published = published,
                    listed = listed,
                    thumbnail = thumbnail,
                    enforcePrivateUnlisted = normalizedMetadata == null,
                )
            } else {
                post.modify(
                    title = title,
                    content = content,
                    published = published,
                    listed = listed,
                    contentHtml = contentHtmlTrust.contentHtml,
                    contentHtmlHash = contentHtmlTrust.contentHtmlHash,
                    contentHtmlSanitizerPolicyVersion = contentHtmlTrust.contentHtmlSanitizerPolicyVersion,
                    contentHtmlTrustState = contentHtmlTrust.contentHtmlTrustState,
                    thumbnail = thumbnail,
                    enforcePrivateUnlisted = normalizedMetadata == null,
                )
            }
            if (normalizedMetadata != null) {
                post.updatePublishingMetadata(
                    scheduledAt = normalizedMetadata.scheduledAt,
                    seriesName = normalizedMetadata.seriesName,
                    seriesOrder = normalizedMetadata.seriesOrder,
                    canonicalUrl = normalizedMetadata.canonicalUrl,
                )
            } else if (post.published) {
                post.scheduledAt = null
            }
            if (post.published && post.publishedAt == null) {
                post.publishedAt = clock.instant()
            }
            summaryWritePolicy
                .resolveForModify(
                    title = title,
                    content = content,
                    previousTitle = previousTitle,
                    previousContent = previousContent,
                    previousSummaryText = previousSummaryText,
                    previousSummarySource = previousSummarySource,
                    submittedSummary = summary,
                    requestedMode = summaryMode,
                )?.let { resolved -> summaryWritePolicy.applyResolvedSummary(post, resolved) }
            if (wasTempDraft) {
                post.isTempDraft = false
                postTempDraftService.clearTrackedTempDraftIfMatches(post.author, post.id)
            }
            slugChanged =
                slugAssignmentSupport.applySlugOnModify(
                    post = post,
                    title = title,
                    explicitBaseSlug = explicitBaseSlug,
                    wasTempDraft = wasTempDraft,
                    wasPublished = wasPublished,
                )
            postRepository.flush()
            afterTags = postTagIndexService.syncPostTags(post)
            currentAttachmentKeys = UploadedFileUrlCodec.extractPartitionedObjectKeysFromContent(post.content)
            postRepository.syncImageReferences(post.id, currentAttachmentKeys.allKeys())
            if (!post.isTempDraft) {
                revisionApplicationService.recordRevision(post)
            }
        } catch (exception: ObjectOptimisticLockingFailureException) {
            logger.warn(
                "post_modify_optimistic_lock_conflict postId={} expectedVersion={} currentVersion={}",
                post.id,
                expectedVersion,
                currentVersion,
                exception,
            )
            throw AppException(ErrorCode.POST_CONCURRENT_EDIT, "다른 세션에서 이미 수정되었습니다. 최신 글을 다시 불러온 뒤 수정해주세요.")
        }
        val isPublic = post.published && post.listed
        val contentHtmlChanged =
            previousContentHtml != post.contentHtml ||
                previousContentHtmlHash != post.contentHtmlHash ||
                previousContentHtmlSanitizerPolicyVersion != post.contentHtmlSanitizerPolicyVersion ||
                previousContentHtmlTrustState != post.contentHtmlTrustState
        val metadataChanged =
            previousSeriesName != post.seriesName ||
                previousSeriesOrder != post.seriesOrder ||
                previousCanonicalUrl != post.canonicalUrl
        val affectsPublicRead = wasPublic || isPublic
        sideEffectDispatcher.enqueue(
            PostWriteSideEffectCommand(
                postId = post.id,
                previousContent = previousContent,
                currentContent = post.content,
                deletedContent = null,
                beforeTags = previousTags,
                afterTags = afterTags,
                cacheInvalidationScope =
                    if (affectsPublicRead) {
                        PostReadCacheInvalidationScope.PublicPostModified(
                            PostReadCacheInvalidationScope.buildPublicPostChangeImpacts(
                                listingVisibilityChanged = wasPublic != isPublic,
                                titleChanged = previousTitle != post.title,
                                contentChanged = previousContent != post.content || contentHtmlChanged || metadataChanged,
                                tagChanged = previousTags != afterTags,
                                summaryChanged =
                                    previousSummaryText != post.summaryText || previousSummarySource != post.summarySource,
                                slugChanged = slugChanged,
                            ),
                        )
                    } else if (wasPublished || post.published) {
                        PostReadCacheInvalidationScope.AdminPostListAndDetail
                    } else {
                        PostReadCacheInvalidationScope.AdminPostListOnly
                    },
                evictReason = "modify",
                recommendationAction = PostRecommendationSideEffect.NONE,
                preExtractedCurrentKeys = currentAttachmentKeys,
                seriesNames =
                    if (affectsPublicRead) {
                        listOfNotNull(previousSeriesName, post.seriesName).distinct()
                    } else {
                        emptyList()
                    },
                clearSeriesOnPublicWrite = false,
            ),
            PostModifiedEvent(
                UUID.randomUUID(),
                PostDto(post),
                MemberDto(actor),
                previousTags,
                afterTags,
                wasPublic = wasPublished,
                previousSlug = if (wasPublished && !wasTempDraft && slugChanged) previousSlug else null,
            ),
        )
        logger.info("post_update_completed postId={} actorId={}", post.id, actor.id)
    }

    private fun writeNewPost(
        persistenceAuthor: Member,
        title: String,
        content: String,
        published: Boolean,
        listed: Boolean,
        contentHtml: String?,
        summary: String?,
        summaryMode: PostSummaryMode,
        normalizedMetadata: PostPublishingMetadataValidator.NormalizedMetadata,
        explicitBaseSlug: String? = null,
    ): WrittenPostResult {
        val resolvedSummary = summaryWritePolicy.resolveForCreate(title, content, summary, summaryMode)
        val contentHtmlTrust = HtmlContentSanitizer.sanitizeForPersistence(contentHtml)
        val post =
            Post(
                author = persistenceAuthor,
                title = title,
                content = content,
                published = published,
                listed = listed,
                contentHtml = contentHtmlTrust.contentHtml,
                contentHtmlHash = contentHtmlTrust.contentHtmlHash,
                contentHtmlSanitizerPolicyVersion = contentHtmlTrust.contentHtmlSanitizerPolicyVersion,
                contentHtmlTrustState = contentHtmlTrust.contentHtmlTrustState,
                thumbnail = PostPreviewExtractor.extractThumbnail(content),
                publishedAt = if (published && normalizedMetadata.scheduledAt == null) clock.instant() else null,
            ).also {
                summaryWritePolicy.applyResolvedSummary(it, resolvedSummary)
                it.updatePublishingMetadata(
                    scheduledAt = normalizedMetadata.scheduledAt,
                    seriesName = normalizedMetadata.seriesName,
                    seriesOrder = normalizedMetadata.seriesOrder,
                    canonicalUrl = normalizedMetadata.canonicalUrl,
                )
            }
        val savedPost = postRepository.saveAndFlush(post)
        slugAssignmentSupport.assignSlugForCreate(savedPost, title, explicitBaseSlug)
        postRepository.flush()
        postHydrationService.hydrateMembersPublishedProfileWorkspaces(listOf(persistenceAuthor))
        val createdTags = postTagIndexService.syncPostTags(savedPost)
        val currentAttachmentKeys = UploadedFileUrlCodec.extractPartitionedObjectKeysFromContent(savedPost.content)
        postRepository.syncImageReferences(savedPost.id, currentAttachmentKeys.allKeys())
        postCounterService.incrementMemberPostsCount(persistenceAuthor)
        if (!savedPost.isTempDraft) {
            revisionApplicationService.recordRevision(savedPost)
        }
        return WrittenPostResult(savedPost, createdTags, currentAttachmentKeys)
    }

    private fun createIdempotencyRequestSlot(
        persistenceAuthor: Member,
        idempotencyKey: String,
    ): PostWriteRequestIdempotency =
        postWriteRequestIdempotencyRepository.saveAndFlush(
            PostWriteRequestIdempotency(
                actor = persistenceAuthor,
                requestKey = idempotencyKey,
            ),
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
    ): Post =
        PostSlugConflictRetry.executeInTransactionWithRetry(transactionManager, logger, "temp-draft-save") {
            val post =
                postRepository.findById(postId).orElse(null)
                    ?: throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
            if (post.deletedAt != null) {
                throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
            }
            post.checkActorCanModify(actor)
            if (!postTempDraftService.isTempDraft(post) || post.published) {
                throw AppException(ErrorCode.BAD_REQUEST, "임시저장 상태의 글만 임시초안 자동저장을 수행할 수 있습니다.")
            }
            postHydrationService.hydratePostAttrs(post)

            val currentVersion = post.version ?: 0L
            if (request.version != null && request.version != currentVersion) {
                throw AppException(
                    ErrorCode.POST_CONCURRENT_EDIT,
                    "다른 세션에서 이미 수정되었습니다. 최신 글을 다시 불러온 뒤 수정해주세요.",
                )
            }

            val previousTitle = post.title
            val previousContent = post.content
            val previousSummaryText = post.summaryText
            val previousSummarySource = post.summarySource
            val previousTags = postTagIndexService.extractNormalizedTags(previousContent)

            val thumbnail =
                request.thumbnail?.trim()?.takeIf(String::isNotBlank)
                    ?: PostPreviewExtractor.extractThumbnail(request.content)

            val resolvedSummary =
                summaryWritePolicy.resolveForModify(
                    title = request.title,
                    content = request.content,
                    previousTitle = previousTitle,
                    previousContent = previousContent,
                    previousSummaryText = previousSummaryText,
                    previousSummarySource = previousSummarySource,
                    submittedSummary = request.summary,
                    requestedMode = request.summaryMode,
                )

            val normalizedMetadata =
                PostPublishingMetadataValidator.normalizeAll(
                    published = false,
                    scheduledAt = request.scheduledAt,
                    existingScheduledAt = post.scheduledAt,
                    seriesName = request.seriesName,
                    seriesOrder = request.seriesOrder,
                    canonicalUrl = request.canonicalUrl,
                    now = clock.instant(),
                )
            val explicitBaseSlug = request.slug?.let(PostSlugPolicy::resolveBaseSlugForExplicitInput)
            val resolvedTempSlug = slugAssignmentSupport.resolveSlugForTempDraftSave(post, explicitBaseSlug)

            val isSameSummary =
                resolvedSummary == null ||
                    (resolvedSummary.text == previousSummaryText && resolvedSummary.source == previousSummarySource)

            val isSameMetadata =
                post.scheduledAt == normalizedMetadata.scheduledAt &&
                    post.seriesName == normalizedMetadata.seriesName &&
                    post.seriesOrder == normalizedMetadata.seriesOrder &&
                    post.canonicalUrl == normalizedMetadata.canonicalUrl &&
                    post.slug == resolvedTempSlug

            val isNoOp =
                previousTitle == request.title &&
                    previousContent == request.content &&
                    post.thumbnail == thumbnail &&
                    isSameSummary &&
                    isSameMetadata

            if (isNoOp) {
                return@executeInTransactionWithRetry post
            }

            post.modify(
                title = request.title,
                content = request.content,
                published = false,
                listed = false,
                thumbnail = thumbnail,
            )
            post.updatePublishingMetadata(
                scheduledAt = normalizedMetadata.scheduledAt,
                seriesName = normalizedMetadata.seriesName,
                seriesOrder = normalizedMetadata.seriesOrder,
                canonicalUrl = normalizedMetadata.canonicalUrl,
            )
            post.slug = resolvedTempSlug
            post.isTempDraft = true
            post.published = false
            post.listed = false
            postTempDraftService.updateTempDraftMarker(post.author, post.id)

            resolvedSummary?.let { resolved -> summaryWritePolicy.applyResolvedSummary(post, resolved) }

            val afterTags = postTagIndexService.syncPostTags(post)
            val currentAttachmentKeys = UploadedFileUrlCodec.extractPartitionedObjectKeysFromContent(post.content)
            postRepository.syncImageReferences(post.id, currentAttachmentKeys.allKeys())
            postRepository.flush()
            sideEffectDispatcher.enqueue(
                PostWriteSideEffectCommand(
                    postId = post.id,
                    previousContent = previousContent,
                    currentContent = post.content,
                    deletedContent = null,
                    beforeTags = previousTags,
                    afterTags = afterTags,
                    cacheInvalidationScope = PostReadCacheInvalidationScope.AdminPostListAndDetail,
                    evictReason = "temp-draft-save",
                    recommendationAction = PostRecommendationSideEffect.NONE,
                    preExtractedCurrentKeys = currentAttachmentKeys,
                ),
                null,
            )
            post
        }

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
