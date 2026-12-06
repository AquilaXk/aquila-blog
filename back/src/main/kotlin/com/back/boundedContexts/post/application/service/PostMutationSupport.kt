package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.member.application.port.output.MemberRepositoryPort
import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.member.dto.MemberDto
import com.back.boundedContexts.post.application.port.output.PostRepositoryPort
import com.back.boundedContexts.post.application.port.output.PostWriteRequestIdempotencyRepositoryPort
import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.domain.PostSlugPolicy
import com.back.boundedContexts.post.domain.PostWriteRequestIdempotency
import com.back.boundedContexts.post.dto.PostDto
import com.back.boundedContexts.post.dto.PostPreviewExtractor
import com.back.boundedContexts.post.dto.PostTempDraftSaveRequest
import com.back.boundedContexts.post.event.PostModifiedEvent
import com.back.boundedContexts.post.event.PostWrittenEvent
import com.back.boundedContexts.post.model.PostSummaryMode
import com.back.global.exception.application.AppException
import com.back.global.exception.application.ErrorCode
import com.back.global.security.application.HtmlContentSanitizer
import com.back.global.storage.application.UploadedFileUrlCodec
import org.slf4j.Logger
import org.springframework.orm.ObjectOptimisticLockingFailureException
import org.springframework.transaction.PlatformTransactionManager
import java.time.Clock
import java.time.Instant
import java.util.UUID

/**
 * 게시글 신규 생성, 본문·메타 수정, 임시초안 자동저장의 영속화 및 후속 부수효과 조율을 담당한다.
 */
internal class PostMutationSupport(
    private val postRepository: PostRepositoryPort,
    private val postWriteRequestIdempotencyRepository: PostWriteRequestIdempotencyRepositoryPort,
    private val memberRepository: MemberRepositoryPort,
    private val postHydrationService: PostHydrationService,
    private val postCounterService: PostCounterService,
    private val postTagIndexService: PostTagIndexService,
    private val postTempDraftService: PostTempDraftService,
    private val summaryWritePolicy: PostSummaryWritePolicy,
    private val slugAssignmentSupport: PostSlugAssignmentSupport,
    private val revisionApplicationService: PostRevisionApplicationService,
    private val sideEffectDispatcher: PostWriteSideEffectDispatcher,
    private val clock: Clock,
    private val transactionManager: PlatformTransactionManager?,
    private val logger: Logger,
    private val hydratePost: (Post) -> Post,
    private val findHydratedById: (Long) -> Post?,
) {
    class WrittenPostResult(
        val post: Post,
        val createdTags: List<String>,
        val currentAttachmentKeys: UploadedFileUrlCodec.PartitionedObjectKeys,
    )

    fun write(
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
                return@executeInTransactionWithRetry findHydratedById(existingRequest.postId!!)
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
        explicitBaseSlug: String?,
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

    fun modifyInternal(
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

    fun saveTempDraft(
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
}
