package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.member.application.port.output.MemberRepositoryPort
import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.member.dto.MemberDto
import com.back.boundedContexts.post.application.port.input.PostUseCase
import com.back.boundedContexts.post.application.port.output.PostRepositoryPort
import com.back.boundedContexts.post.application.port.output.PostRevisionRepositoryPort
import com.back.boundedContexts.post.application.port.output.PostWriteRequestIdempotencyRepositoryPort
import com.back.boundedContexts.post.application.port.output.SecureTipPort
import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.domain.PostWriteRequestIdempotency
import com.back.boundedContexts.post.dto.AdmDeletedPostDto
import com.back.boundedContexts.post.dto.AdmDeletedPostSnapshotDto
import com.back.boundedContexts.post.dto.AdmPostFacetCounts
import com.back.boundedContexts.post.dto.PostDto
import com.back.boundedContexts.post.dto.PostInteractionReadStateDto
import com.back.boundedContexts.post.dto.PostPreviewExtractor
import com.back.boundedContexts.post.dto.PostRevisionSnapshotDto
import com.back.boundedContexts.post.dto.PostRevisionSummaryDto
import com.back.boundedContexts.post.dto.PublicBacklinkCandidateProjection
import com.back.boundedContexts.post.dto.PublicPostDetailContentCacheDto
import com.back.boundedContexts.post.dto.PublicSearchFacetsResBody
import com.back.boundedContexts.post.dto.PublicSeriesArchiveRowProjection
import com.back.boundedContexts.post.dto.PublicSeriesPostItemDto
import com.back.boundedContexts.post.dto.PublicSitemapPostItemDto
import com.back.boundedContexts.post.dto.PublicWikilinkCatalogItemDto
import com.back.boundedContexts.post.dto.TagCountDto
import com.back.boundedContexts.post.event.PostDeletedEvent
import com.back.boundedContexts.post.event.PostModifiedEvent
import com.back.boundedContexts.post.event.PostWrittenEvent
import com.back.boundedContexts.post.model.PostSummaryMode
import com.back.boundedContexts.post.model.PostSummarySource
import com.back.boundedContexts.post.model.isAutoRefreshable
import com.back.global.exception.application.AppException
import com.back.global.exception.application.ErrorCode
import com.back.global.security.application.ContentHtmlTrustState
import com.back.global.security.application.HtmlContentSanitizer
import com.back.global.storage.application.UploadedFileRetentionService
import com.back.global.storage.application.UploadedFileUrlCodec
import com.back.global.task.application.TaskFacade
import com.back.standard.dto.EventPayload
import com.back.standard.dto.page.PagedResult
import com.back.standard.dto.post.type1.PostSearchSortType1
import com.back.standard.extensions.getOrThrow
import org.slf4j.LoggerFactory
import org.springframework.orm.ObjectOptimisticLockingFailureException
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.transaction.support.TransactionSynchronization
import org.springframework.transaction.support.TransactionSynchronizationManager
import tools.jackson.databind.ObjectMapper
import java.nio.charset.StandardCharsets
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
    private val postRecommendRankingService: PostRecommendRankingService,
    private val postKeywordSearchPipelineService: PostKeywordSearchPipelineService,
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
) : PostUseCase {
    private val logger = LoggerFactory.getLogger(PostApplicationService::class.java)

    private data class WrittenPostResult(
        val post: Post,
        val createdTags: List<String>,
        val currentAttachmentKeys: UploadedFileUrlCodec.PartitionedObjectKeys,
    )

    override fun count(): Long = postRepository.count()

    @Transactional(readOnly = true)
    override fun getAdminPostFacetCounts(): AdmPostFacetCounts = postRepository.getAdminPostFacetCounts()

    override fun randomSecureTip(): String = secureTipPort.randomSecureTip()

    @Transactional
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
    ): Post {
        validateCreateSummaryIntent(summary, summaryMode)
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
                    author = author,
                    persistenceAuthor = persistenceAuthor,
                    title = title,
                    content = content,
                    published = published,
                    listed = listed,
                    contentHtml = contentHtml,
                    summary = summary,
                    summaryMode = summaryMode,
                    normalizedMetadata = normalizedMetadata,
                )
            return completePostWrite(
                written.post,
                author,
                written.createdTags,
                written.currentAttachmentKeys,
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
            return findById(existingRequest.postId!!)
                ?: throw AppException(ErrorCode.POST_CONCURRENT_EDIT, "이전 작성 요청 결과를 확인할 수 없습니다. 다시 시도해주세요.")
        }

        val requestSlot = existingRequest ?: createIdempotencyRequestSlot(lockedAuthor, normalizedIdempotencyKey)

        val written =
            writeNewPost(
                author = lockedAuthor,
                persistenceAuthor = lockedAuthor,
                title = title,
                content = content,
                published = published,
                listed = listed,
                contentHtml = contentHtml,
                summary = summary,
                summaryMode = summaryMode,
                normalizedMetadata = normalizedMetadata,
            )

        requestSlot.postId = written.post.id
        postWriteRequestIdempotencyRepository.save(requestSlot)
        return completePostWrite(
            written.post,
            author,
            written.createdTags,
            written.currentAttachmentKeys,
            normalizedIdempotencyKey,
        )
    }

    private fun completePostWrite(
        post: Post,
        actor: Member,
        createdTags: List<String>,
        currentAttachmentKeys: UploadedFileUrlCodec.PartitionedObjectKeys,
        idempotencyKey: String? = null,
    ): Post {
        val isPublic = isPubliclyListed(post)
        enqueuePostWriteSideEffect(
            PostWriteSideEffectCommand(
                postId = post.id,
                previousContent = null,
                currentContent = post.content,
                deletedContent = null,
                beforeTags = emptyList(),
                afterTags = createdTags,
                cacheInvalidationScope =
                    resolveLifecycleCacheInvalidationScope(
                        published = post.published,
                        listed = post.listed,
                        publicScope = PostReadCacheInvalidationScope.PublicPostCreated,
                    ),
                evictReason = if (idempotencyKey == null) "write" else "write-idempotent",
                recommendationAction = recommendationActionFor(isPublic),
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
    override fun findById(id: Long): Post? =
        postRepository
            .findById(id)
            .getOrNull()
            ?.also { post ->
                postHydrationService.hydratePostAttrs(post)
                postHydrationService.hydrateMembersPublishedProfileWorkspaces(listOf(post.author))
            }

    @Transactional
    override fun findByIdForUpdate(id: Long): Post? =
        postRepository
            .findByIdForUpdate(id)
            .getOrNull()
            ?.also { post ->
                postHydrationService.hydratePostAttrs(post)
                postHydrationService.hydrateMembersPublishedProfileWorkspaces(listOf(post.author))
            }

    @Transactional(readOnly = true)
    override fun findPublicDetailById(id: Long): Post? =
        postRepository
            .findPublicDetailById(id)
            ?.also { post ->
                postHydrationService.hydratePostAttrs(post)
                postHydrationService.hydrateMembersPublishedProfileWorkspaces(listOf(post.author))
            }

    override fun findPublicDetailContentById(id: Long): PublicPostDetailContentCacheDto? = postRepository.findPublicDetailContentById(id)

    @Transactional(readOnly = true)
    override fun findInteractionReadStateById(id: Long): PostInteractionReadStateDto? = postRepository.findInteractionReadStateById(id)

    override fun isPublicDetailReadable(id: Long): Boolean = postRepository.isPublicDetailReadable(id)

    override fun findLatest(): Post? = postRepository.findFirstByOrderByIdDesc()

    @Transactional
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
    ): Post {
        val post = postRepository.findById(id).getOrNull().getOrThrow()
        modify(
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
        )
        return post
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
    ) {
        val currentVersion = post.version ?: 0L
        val wasTempDraft = postTempDraftService.isTempDraft(post)
        verifyExpectedVersion(currentVersion, expectedVersion)
        postHydrationService.hydratePostAttrs(post)
        postHydrationService.hydrateMembersPublishedProfileWorkspaces(listOf(post.author))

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
        val wasPublic = isPubliclyListed(post)
        val wasPublished = post.published
        val previousTags = postTagIndexService.extractNormalizedTags(previousContent)
        val thumbnail = PostPreviewExtractor.extractThumbnail(content)
        val afterTags: List<String>
        val currentAttachmentKeys: UploadedFileUrlCodec.PartitionedObjectKeys
        try {
            val contentHtmlTrust =
                if (contentHtml == null) {
                    null
                } else {
                    HtmlContentSanitizer.sanitizeForPersistence(contentHtml)
                }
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
            resolveModifiedSummary(
                title = title,
                content = content,
                previousTitle = previousTitle,
                previousContent = previousContent,
                previousSummaryText = previousSummaryText,
                previousSummarySource = previousSummarySource,
                submittedSummary = summary,
                requestedMode = summaryMode,
            )?.let { resolved -> post.applyResolvedSummary(resolved) }
            if (wasTempDraft) {
                post.isTempDraft = false
                postTempDraftService.clearTrackedTempDraftIfMatches(post.author, post.id)
            }
            postRepository.flush()
            afterTags = postTagIndexService.syncPostTags(post)
            currentAttachmentKeys = UploadedFileUrlCodec.extractPartitionedObjectKeysFromContent(post.content)
            postRepository.syncImageReferences(
                post.id,
                currentAttachmentKeys.allKeys(),
            )
            if (!post.isTempDraft) {
                recordPostRevision(post)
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
        val isPublic = isPubliclyListed(post)
        val listingVisibilityChanged = wasPublic != isPublic
        val contentChanged = previousContent != post.content
        val contentHtmlChanged =
            previousContentHtml != post.contentHtml ||
                previousContentHtmlHash != post.contentHtmlHash ||
                previousContentHtmlSanitizerPolicyVersion != post.contentHtmlSanitizerPolicyVersion ||
                previousContentHtmlTrustState != post.contentHtmlTrustState
        val titleChanged = previousTitle != post.title
        val summaryChanged = previousSummaryText != post.summaryText || previousSummarySource != post.summarySource
        val metadataChanged =
            previousSeriesName != post.seriesName ||
                previousSeriesOrder != post.seriesOrder ||
                previousCanonicalUrl != post.canonicalUrl
        val tagChanged = previousTags != afterTags
        val affectsPublicRead = wasPublic || isPublic
        enqueuePostWriteSideEffect(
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
                            buildPublicPostChangeImpacts(
                                listingVisibilityChanged = listingVisibilityChanged,
                                titleChanged = titleChanged,
                                contentChanged = contentChanged || contentHtmlChanged || metadataChanged,
                                tagChanged = tagChanged,
                                summaryChanged = summaryChanged,
                            ),
                        )
                    } else if (wasPublished || post.published) {
                        PostReadCacheInvalidationScope.AdminPostListAndDetail
                    } else {
                        PostReadCacheInvalidationScope.AdminPostListOnly
                    },
                evictReason = "modify",
                recommendationAction = recommendationActionFor(isPublic),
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
            ),
        )
        logger.info("post_update_completed postId={} actorId={}", post.id, actor.id)
    }

    private fun writeNewPost(
        author: Member,
        persistenceAuthor: Member,
        title: String,
        content: String,
        published: Boolean,
        listed: Boolean,
        contentHtml: String?,
        summary: String?,
        summaryMode: PostSummaryMode,
        normalizedMetadata: PostPublishingMetadataValidator.NormalizedMetadata,
    ): WrittenPostResult {
        val resolvedSummary = resolveCreatedSummary(title, content, summary, summaryMode)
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
                it.applyResolvedSummary(resolvedSummary)
                it.updatePublishingMetadata(
                    scheduledAt = normalizedMetadata.scheduledAt,
                    seriesName = normalizedMetadata.seriesName,
                    seriesOrder = normalizedMetadata.seriesOrder,
                    canonicalUrl = normalizedMetadata.canonicalUrl,
                )
            }
        val savedPost = postRepository.saveAndFlush(post)
        postHydrationService.hydrateMembersPublishedProfileWorkspaces(listOf(persistenceAuthor))
        val createdTags = postTagIndexService.syncPostTags(savedPost)
        val currentAttachmentKeys = UploadedFileUrlCodec.extractPartitionedObjectKeysFromContent(savedPost.content)
        postRepository.syncImageReferences(
            savedPost.id,
            currentAttachmentKeys.allKeys(),
        )
        postCounterService.incrementMemberPostsCount(persistenceAuthor)
        if (!savedPost.isTempDraft) {
            recordPostRevision(savedPost)
        }
        return WrittenPostResult(savedPost, createdTags, currentAttachmentKeys)
    }

    private fun resolveCreatedSummary(
        title: String,
        content: String,
        submittedSummary: String?,
        requestedMode: PostSummaryMode,
    ): PostSummaryResolver.ResolvedPostSummary =
        when (requestedMode) {
            PostSummaryMode.AUTO -> {
                PostSummaryResolver.resolveAutomatic(title, content)
            }
            PostSummaryMode.MANUAL -> PostSummaryResolver.resolveManual(content, checkNotNull(submittedSummary))
        }

    private fun resolveModifiedSummary(
        title: String,
        content: String,
        previousTitle: String,
        previousContent: String,
        previousSummaryText: String?,
        previousSummarySource: PostSummarySource,
        submittedSummary: String?,
        requestedMode: PostSummaryMode?,
    ): PostSummaryResolver.ResolvedPostSummary? =
        when (requestedMode) {
            PostSummaryMode.AUTO -> {
                requireAutomaticSummary(submittedSummary)
                PostSummaryResolver.resolveAutomatic(title, content)
            }
            PostSummaryMode.MANUAL -> PostSummaryResolver.resolveManual(content, requireNonBlankManualSummary(submittedSummary))
            null -> {
                if (submittedSummary != null) throw AppException(ErrorCode.BAD_REQUEST, "summaryMode를 명시해야 합니다.")
                if (
                    content != previousContent &&
                    previousSummarySource.isAutoRefreshable &&
                    (
                        previousSummaryText == null ||
                            previousSummaryText == PostSummaryResolver.resolveAutomatic(previousTitle, previousContent).text
                    )
                ) {
                    PostSummaryResolver.resolveAutomatic(title, content)
                } else {
                    null
                }
            }
        }

    private fun validateCreateSummaryIntent(
        summary: String?,
        mode: PostSummaryMode,
    ) {
        when (mode) {
            PostSummaryMode.AUTO -> requireAutomaticSummary(summary)
            PostSummaryMode.MANUAL -> requireNonBlankManualSummary(summary)
        }
    }

    private fun requireAutomaticSummary(summary: String?) {
        if (summary != null) {
            throw AppException(ErrorCode.BAD_REQUEST, "AUTO 요약에는 summary를 지정할 수 없습니다.")
        }
    }

    private fun requireNonBlankManualSummary(summary: String?): String =
        summary?.takeIf { it.isNotBlank() }
            ?: throw AppException(ErrorCode.BAD_REQUEST, "MANUAL 요약은 비워둘 수 없습니다.")

    private fun Post.applyResolvedSummary(resolved: PostSummaryResolver.ResolvedPostSummary) {
        updateCanonicalSummary(
            text = resolved.text,
            source = resolved.source,
            contentHash = resolved.contentHash,
            algorithmVersion = resolved.algorithmVersion,
            generatedAt = resolved.generatedAt,
        )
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
    ) {
        val post = postRepository.findByIdForUpdate(id).getOrNull().getOrThrow()
        delete(post, actor)
    }

    @Transactional
    override fun delete(
        post: Post,
        actor: Member,
    ) {
        val sideEffect = performSoftDelete(post, actor)
        enqueuePostWriteSideEffect(sideEffect.command, sideEffect.domainEvent)
        logger.info("post_delete_completed postId={} actorId={}", post.id, actor.id)
    }

    private fun performSoftDelete(
        post: Post,
        actor: Member,
    ): QueuedPostSideEffect {
        val deletedPostContent = post.content
        val wasTempDraft = postTempDraftService.isTempDraft(post)
        val beforeTags = postTagIndexService.extractNormalizedTags(deletedPostContent)

        val softDeleted = postRepository.softDeleteById(post.id)
        if (!softDeleted) {
            throw AppException(ErrorCode.NOT_FOUND, "${post.id}번 글을 찾을 수 없습니다.")
        }
        postRepository.deleteImageReferencesByPostId(post.id)
        if (wasTempDraft) {
            postTempDraftService.clearTrackedTempDraftIfMatches(post.author, post.id)
        }
        postCounterService.decrementMemberPostsCount(Member(post.author.id))
        postHydrationService.hydratePostAttrs(post)
        postHydrationService.hydrateMembersPublishedProfileWorkspaces(listOf(post.author))

        val wasPublic = isPubliclyListed(post)
        val command =
            PostWriteSideEffectCommand(
                postId = post.id,
                previousContent = null,
                currentContent = null,
                deletedContent = deletedPostContent,
                beforeTags = beforeTags,
                afterTags = emptyList(),
                cacheInvalidationScope =
                    resolveLifecycleCacheInvalidationScope(
                        published = post.published,
                        listed = post.listed,
                        publicScope = PostReadCacheInvalidationScope.PublicPostDeleted,
                    ),
                evictReason = "soft-delete",
                recommendationAction = PostRecommendationSideEffect.EVICT,
                seriesNames = if (wasPublic) listOfNotNull(post.seriesName) else emptyList(),
                clearSeriesOnPublicWrite = false,
            )
        val event =
            PostDeletedEvent(
                UUID.randomUUID(),
                PostDto(post),
                MemberDto(actor),
                beforeTags,
                emptyList(),
            )
        return QueuedPostSideEffect(command = command, domainEvent = event)
    }

    private data class QueuedPostSideEffect(
        val command: PostWriteSideEffectCommand,
        val domainEvent: EventPayload,
    )

    @Transactional
    override fun incrementHit(post: Post) {
        postCounterService.incrementHit(post)
        postHitSideEffectQueue.enqueue(post.id)
        invalidatePublicDetailCountersAfterCommit(post.id, "hit")
    }

    @Transactional
    override fun incrementHit(postId: Long): Int {
        val hitCount = postCounterService.incrementHit(postId)
        postHitSideEffectQueue.enqueue(postId)
        invalidatePublicDetailCountersAfterCommit(postId, "hit")
        return hitCount
    }

    @Transactional
    override fun incrementLike(post: Post) {
        postCounterService.incrementLike(post)
        postHitSideEffectQueue.enqueue(post.id, "like")
        invalidatePublicDetailCountersAfterCommit(post.id, "like")
    }

    @Transactional
    override fun incrementLike(postId: Long): Int {
        val likesCount = postCounterService.incrementLike(postId)
        postHitSideEffectQueue.enqueue(postId, "like")
        invalidatePublicDetailCountersAfterCommit(postId, "like")
        return likesCount
    }

    @Transactional
    override fun decrementLike(post: Post) {
        postCounterService.decrementLike(post)
        postHitSideEffectQueue.enqueue(post.id, "unlike")
        invalidatePublicDetailCountersAfterCommit(post.id, "unlike")
    }

    @Transactional
    override fun decrementLike(postId: Long): Int {
        val likesCount = postCounterService.decrementLike(postId)
        postHitSideEffectQueue.enqueue(postId, "unlike")
        invalidatePublicDetailCountersAfterCommit(postId, "unlike")
        return likesCount
    }

    @Transactional
    override fun likePost(
        postId: Long,
        memberId: Long,
    ): Int {
        postCounterService.likePostByMember(postId, memberId)?.let { updated ->
            postHitSideEffectQueue.enqueue(postId, "like")
            invalidatePublicDetailCountersAfterCommit(postId, "like")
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
            invalidatePublicDetailCountersAfterCommit(postId, "unlike")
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

    override fun findRecommendedExplorePage(
        page: Int,
        pageSize: Int,
    ): PagedResult<Post> = findRecommendedExplorePage(page, pageSize, null)

    override fun findRecommendedExplorePage(
        page: Int,
        pageSize: Int,
        preloadedTagCounts: List<TagCountDto>?,
    ): PagedResult<Post> {
        val safePage = page.coerceAtLeast(1)
        val safePageSize = pageSize.coerceIn(1, 100)

        if (!postRecommendRankingService.isEnabledForPage(safePage, safePageSize)) {
            return findPagedByKw("", PostSearchSortType1.CREATED_AT, safePage, safePageSize)
        }

        val poolSize = postRecommendRankingService.resolveCandidatePoolSize(safePageSize)
        val candidateResult =
            findAndHydratePagedPosts(page = 1, pageSize = poolSize) {
                postRepository.findQPagedByKw(
                    PostRepositoryPort.PagedQuery(
                        kw = "",
                        zeroBasedPage = 0,
                        pageSize = poolSize,
                        sortProperty = PostSearchSortType1.CREATED_AT.property,
                        sortAscending = false,
                    ),
                )
            }
        if (candidateResult.content.isEmpty()) {
            return PagedResult(
                content = emptyList(),
                page = safePage,
                pageSize = safePageSize,
                totalElements = 0,
            )
        }

        return postRecommendRankingService.rerank(
            candidates = candidateResult.content,
            tagCounts = preloadedTagCounts ?: getPublicTagCounts(),
            page = safePage,
            pageSize = safePageSize,
            candidateTotalElements = candidateResult.totalElements,
        )
    }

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
    ): PagedResult<AdmDeletedPostDto> {
        val pageResult =
            postRepository.findDeletedPagedByKw(
                PostRepositoryPort.DeletedPagedQuery(
                    kw = kw,
                    zeroBasedPage = page - 1,
                    pageSize = pageSize,
                ),
            )
        return PagedResult(
            content = pageResult.content,
            page = page,
            pageSize = pageSize,
            totalElements = pageResult.totalElements,
        )
    }

    @Transactional
    override fun restoreDeletedByIdForAdmin(id: Long): Post {
        val snapshot =
            postRepository.findDeletedSnapshotById(id)
                ?: throw AppException(ErrorCode.NOT_FOUND, "해당 글을 찾을 수 없습니다.")
        return restoreDeletedBySnapshotForAdmin(snapshot)
    }

    internal fun restoreDeletedBySnapshotForAdmin(snapshot: AdmDeletedPostSnapshotDto): Post {
        val restored = restoreDeletedPostsBySnapshots(listOf(snapshot)).single()
        enqueuePostWriteSideEffect(restored.sideEffect.command, restored.sideEffect.domainEvent)
        return restored.post
    }

    private data class RestoredPostResult(
        val post: Post,
        val sideEffect: QueuedPostSideEffect,
    )

    private fun restoreDeletedPostsBySnapshots(
        snapshots: List<AdmDeletedPostSnapshotDto>,
        useBatchLookup: Boolean = false,
    ): List<RestoredPostResult> {
        if (snapshots.isEmpty()) return emptyList()
        snapshots.forEach { snapshot ->
            val id = snapshot.id
            val restored = postRepository.restoreDeletedById(id)
            if (!restored) {
                throw AppException(ErrorCode.NOT_FOUND, "이미 복구되었거나 존재하지 않는 글입니다.")
            }
            val authorRef = Member(snapshot.authorId)
            postCounterService.incrementMemberPostsCount(authorRef)
            uploadedFileRetentionService.restoreDeletedPostAttachments(
                postId = id,
                content = snapshot.content,
            )
        }

        val restoredPostsById =
            if (!useBatchLookup && snapshots.size == 1) {
                val id = snapshots.single().id
                val restoredPost =
                    postRepository.findById(id).getOrNull()
                        ?: throw AppException(ErrorCode.NOT_FOUND, "복구된 글을 확인할 수 없습니다.")
                mapOf(id to restoredPost)
            } else {
                postRepository.findAllByIds(snapshots.map { it.id }).associateBy { it.id }
            }
        val restoredPosts =
            snapshots.map { snapshot ->
                restoredPostsById[snapshot.id]
                    ?: throw AppException(ErrorCode.NOT_FOUND, "복구된 글을 확인할 수 없습니다.")
            }
        postHydrationService.hydratePostAttrs(restoredPosts)
        postHydrationService.hydrateMembersPublishedProfileWorkspaces(restoredPosts.map { it.author })

        return restoredPosts.map { restoredPost ->
            val restoredTags = postTagIndexService.syncPostTags(restoredPost)
            postRepository.syncImageReferences(
                restoredPost.id,
                UploadedFileUrlCodec.extractObjectKeysFromContent(restoredPost.content),
            )
            val isPublic = isPubliclyListed(restoredPost)
            val sideEffect =
                QueuedPostSideEffect(
                    command =
                        PostWriteSideEffectCommand(
                            postId = restoredPost.id,
                            previousContent = null,
                            currentContent = null,
                            deletedContent = null,
                            beforeTags = emptyList(),
                            afterTags = restoredTags,
                            cacheInvalidationScope =
                                resolveLifecycleCacheInvalidationScope(
                                    published = restoredPost.published,
                                    listed = restoredPost.listed,
                                    publicScope = PostReadCacheInvalidationScope.PublicPostRestored,
                                ),
                            evictReason = "restore",
                            recommendationAction = recommendationActionFor(isPublic),
                            seriesNames = if (isPublic) listOfNotNull(restoredPost.seriesName) else emptyList(),
                            clearSeriesOnPublicWrite = false,
                        ),
                    domainEvent =
                        PostModifiedEvent(
                            UUID.randomUUID(),
                            PostDto(restoredPost),
                            MemberDto(restoredPost.author),
                            emptyList(),
                            restoredTags,
                            wasPublic = restoredPost.published,
                        ),
                )
            RestoredPostResult(post = restoredPost, sideEffect = sideEffect)
        }
    }

    @Transactional
    override fun hardDeleteDeletedByIdForAdmin(id: Long) {
        val snapshot =
            postRepository.findDeletedSnapshotById(id)
                ?: throw AppException(ErrorCode.NOT_FOUND, "해당 글을 찾을 수 없습니다.")
        hardDeleteDeletedBySnapshotForAdmin(snapshot)
    }

    internal fun hardDeleteDeletedBySnapshotForAdmin(snapshot: AdmDeletedPostSnapshotDto) {
        val sideEffect = performHardDeleteBySnapshot(snapshot)
        enqueuePostWriteSideEffect(sideEffect.command, sideEffect.domainEvent)
    }

    private fun performHardDeleteBySnapshot(snapshot: AdmDeletedPostSnapshotDto): QueuedPostSideEffect {
        val id = snapshot.id
        val hardDeleted = postRepository.hardDeleteDeletedById(id)
        if (!hardDeleted) {
            throw AppException(ErrorCode.NOT_FOUND, "이미 영구삭제되었거나 존재하지 않는 글입니다.")
        }
        postRepository.deleteImageReferencesByPostId(id)
        postRevisionRepository?.deleteByPostId(id)

        val beforeTags = postTagIndexService.extractNormalizedTags(snapshot.content)
        val wasPublic = snapshot.published && snapshot.listed
        val command =
            PostWriteSideEffectCommand(
                postId = id,
                previousContent = null,
                currentContent = null,
                deletedContent = snapshot.content,
                beforeTags = beforeTags,
                afterTags = emptyList(),
                cacheInvalidationScope =
                    resolveLifecycleCacheInvalidationScope(
                        published = snapshot.published,
                        listed = snapshot.listed,
                        publicScope = PostReadCacheInvalidationScope.PublicPostHardDeleted,
                    ),
                evictReason = "hard-delete",
                recommendationAction = PostRecommendationSideEffect.EVICT,
                seriesNames = emptyList(),
                clearSeriesOnPublicWrite = wasPublic,
            )
        val event =
            PostDeletedEvent(
                UUID.randomUUID(),
                toDeletedSnapshotPostDto(snapshot, beforeTags),
                toDeletedSnapshotActorDto(snapshot.authorId),
                beforeTags,
                emptyList(),
            )
        return QueuedPostSideEffect(command = command, domainEvent = event)
    }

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

    @Transactional
    override fun saveTempDraft(
        actor: Member,
        postId: Long,
        request: com.back.boundedContexts.post.dto.PostTempDraftSaveRequest,
    ): Post {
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
            resolveModifiedSummary(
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

        val isSameSummary =
            resolvedSummary == null ||
                (resolvedSummary.text == previousSummaryText && resolvedSummary.source == previousSummarySource)

        val isSameMetadata =
            post.scheduledAt == normalizedMetadata.scheduledAt &&
                post.seriesName == normalizedMetadata.seriesName &&
                post.seriesOrder == normalizedMetadata.seriesOrder &&
                post.canonicalUrl == normalizedMetadata.canonicalUrl

        val isNoOp =
            previousTitle == request.title &&
                previousContent == request.content &&
                post.thumbnail == thumbnail &&
                isSameSummary &&
                isSameMetadata

        if (isNoOp) {
            return post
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
        post.isTempDraft = true
        post.published = false
        post.listed = false
        postTempDraftService.updateTempDraftMarker(post.author, post.id)

        resolvedSummary?.let { resolved -> post.applyResolvedSummary(resolved) }

        val afterTags = postTagIndexService.syncPostTags(post)
        val currentAttachmentKeys = UploadedFileUrlCodec.extractPartitionedObjectKeysFromContent(post.content)
        postRepository.syncImageReferences(
            post.id,
            currentAttachmentKeys.allKeys(),
        )
        postRepository.flush()
        enqueuePostWriteSideEffect(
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
        )
        return post
    }

    @Transactional
    override fun getOrCreateTemp(author: Member): Pair<Post, Boolean> =
        postTempDraftService.getOrCreateTemp(author).also { (post, created) ->
            if (created) {
                val invalidator = postReadCacheInvalidator ?: return@also
                val request =
                    PostReadCacheInvalidationRequest(
                        postId = post.id,
                        beforeTags = emptyList(),
                        afterTags = emptyList(),
                        scope = PostReadCacheInvalidationScope.AdminPostListOnly,
                        evictReason = "temp-draft-create",
                    )
                scheduleCacheInvalidationAfterCommit(post.id) {
                    invalidator.invalidate(request)
                }
            }
        }

    @Transactional(readOnly = true)
    override fun isTempDraft(post: Post): Boolean = postTempDraftService.isTempDraft(post)

    @Transactional(readOnly = true)
    override fun resolveTempDraftPostIds(posts: List<Post>): Set<Long> = postTempDraftService.resolveTempDraftPostIds(posts)

    @Transactional(readOnly = true)
    override fun listTempDrafts(author: Member): List<Post> =
        postTempDraftService.listTempDrafts(author).also { drafts ->
            if (drafts.isNotEmpty()) {
                postHydrationService.hydratePostAttrs(drafts)
                postHydrationService.hydrateMembersPublishedProfileWorkspaces(drafts.map { it.author })
            }
        }

    @Transactional
    override fun createNewTempDraft(author: Member): Post =
        postTempDraftService.createNewTempDraft(author).also { post ->
            postHydrationService.hydratePostAttrs(post)
            postHydrationService.hydrateMembersPublishedProfileWorkspaces(listOf(post.author))
            val invalidator = postReadCacheInvalidator ?: return@also
            val request =
                PostReadCacheInvalidationRequest(
                    postId = post.id,
                    beforeTags = emptyList(),
                    afterTags = emptyList(),
                    scope = PostReadCacheInvalidationScope.AdminPostListOnly,
                    evictReason = "temp-draft-create-new",
                )
            scheduleCacheInvalidationAfterCommit(post.id) {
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

    /**
     * 참조 구현: apache/answer (Apache-2.0), TryGhost/Ghost (MIT)
     * 관리자 글 일괄 처리(벌크 액션). 중복 ID를 순서대로 distinct 처리하고 커밋 후 캐시 무효화 수행.
     */
    @Transactional
    override fun bulkActionForAdmin(
        actor: Member,
        ids: List<Long>,
        action: com.back.boundedContexts.post.dto.AdmPostBulkActionType,
    ): com.back.boundedContexts.post.dto.AdmPostBulkActionResBody {
        val distinctIds = ids.distinct()
        if (distinctIds.isEmpty()) {
            return com.back.boundedContexts.post.dto.AdmPostBulkActionResBody(
                processedCount = 0,
                ids = emptyList(),
            )
        }
        val processedIds = mutableListOf<Long>()
        val pendingVisibilityChanges = mutableListOf<BulkVisibilityChange>()
        val pendingSideEffects = mutableListOf<QueuedPostSideEffect>()
        val activePostsById =
            when (action) {
                com.back.boundedContexts.post.dto.AdmPostBulkActionType.DELETE,
                com.back.boundedContexts.post.dto.AdmPostBulkActionType.PUBLISH_LISTED,
                com.back.boundedContexts.post.dto.AdmPostBulkActionType.PUBLISH_UNLISTED,
                com.back.boundedContexts.post.dto.AdmPostBulkActionType.UNPUBLISH_PRIVATE,
                -> postRepository.findAllByIds(distinctIds).associateBy { it.id }
                com.back.boundedContexts.post.dto.AdmPostBulkActionType.RESTORE,
                com.back.boundedContexts.post.dto.AdmPostBulkActionType.HARD_DELETE,
                -> emptyMap()
            }
        val deletedSnapshotsById =
            when (action) {
                com.back.boundedContexts.post.dto.AdmPostBulkActionType.RESTORE,
                com.back.boundedContexts.post.dto.AdmPostBulkActionType.HARD_DELETE,
                -> postRepository.findDeletedSnapshotsByIds(distinctIds)
                com.back.boundedContexts.post.dto.AdmPostBulkActionType.DELETE,
                com.back.boundedContexts.post.dto.AdmPostBulkActionType.PUBLISH_LISTED,
                com.back.boundedContexts.post.dto.AdmPostBulkActionType.PUBLISH_UNLISTED,
                com.back.boundedContexts.post.dto.AdmPostBulkActionType.UNPUBLISH_PRIVATE,
                -> emptyMap()
            }

        if (activePostsById.isNotEmpty()) {
            val activePosts = activePostsById.values.toList()
            postHydrationService.hydratePostAttrs(activePosts)
            postHydrationService.hydrateMembersPublishedProfileWorkspaces(activePosts.map { it.author })
        }

        when (action) {
            com.back.boundedContexts.post.dto.AdmPostBulkActionType.DELETE -> {
                for (id in distinctIds) {
                    val post = activePostsById[id]
                    if (post != null && post.deletedAt == null) {
                        pendingSideEffects.add(performSoftDelete(post, actor))
                        processedIds.add(id)
                    }
                }
            }
            com.back.boundedContexts.post.dto.AdmPostBulkActionType.RESTORE -> {
                val targetSnapshots = distinctIds.mapNotNull(deletedSnapshotsById::get)
                val restoredResults = restoreDeletedPostsBySnapshots(targetSnapshots, useBatchLookup = true)
                restoredResults.forEach { result ->
                    pendingSideEffects.add(result.sideEffect)
                    processedIds.add(result.post.id)
                }
            }
            com.back.boundedContexts.post.dto.AdmPostBulkActionType.HARD_DELETE -> {
                for (id in distinctIds) {
                    val snapshot = deletedSnapshotsById[id]
                    if (snapshot != null) {
                        pendingSideEffects.add(performHardDeleteBySnapshot(snapshot))
                        processedIds.add(id)
                    }
                }
            }
            com.back.boundedContexts.post.dto.AdmPostBulkActionType.PUBLISH_LISTED -> {
                for (id in distinctIds) {
                    collectBulkVisibilityChange(
                        actor = actor,
                        post = activePostsById[id],
                        targetPublished = true,
                        targetListed = true,
                        processedIds = processedIds,
                        pendingChanges = pendingVisibilityChanges,
                    )
                }
            }
            com.back.boundedContexts.post.dto.AdmPostBulkActionType.PUBLISH_UNLISTED -> {
                for (id in distinctIds) {
                    collectBulkVisibilityChange(
                        actor = actor,
                        post = activePostsById[id],
                        targetPublished = true,
                        targetListed = false,
                        processedIds = processedIds,
                        pendingChanges = pendingVisibilityChanges,
                    )
                }
            }
            com.back.boundedContexts.post.dto.AdmPostBulkActionType.UNPUBLISH_PRIVATE -> {
                for (id in distinctIds) {
                    collectBulkVisibilityChange(
                        actor = actor,
                        post = activePostsById[id],
                        targetPublished = false,
                        targetListed = false,
                        processedIds = processedIds,
                        pendingChanges = pendingVisibilityChanges,
                    )
                }
            }
        }

        flushBulkVisibilityChanges(actor, pendingVisibilityChanges, pendingSideEffects)
        flushBulkSideEffects(pendingSideEffects)

        return com.back.boundedContexts.post.dto.AdmPostBulkActionResBody(
            processedCount = processedIds.size,
            ids = processedIds,
        )
    }

    private data class BulkVisibilityChange(
        val post: Post,
        val wasPublished: Boolean,
        val wasPublic: Boolean,
        val isPublic: Boolean,
        val tags: List<String>,
    )

    private fun collectBulkVisibilityChange(
        actor: Member,
        post: Post?,
        targetPublished: Boolean,
        targetListed: Boolean,
        processedIds: MutableList<Long>,
        pendingChanges: MutableList<BulkVisibilityChange>,
    ) {
        if (post == null || post.deletedAt != null) return
        if (postTempDraftService.isTempDraft(post)) {
            modify(
                actor = actor,
                post = post,
                title = post.title,
                content = post.content,
                published = targetPublished,
                listed = targetListed,
                expectedVersion = post.version ?: 0L,
                contentHtml = null,
                summary = null,
                summaryMode = null,
                scheduledAt = null,
                seriesName = post.seriesName,
                seriesOrder = post.seriesOrder,
                canonicalUrl = post.canonicalUrl,
                updatePublishingMetadata = true,
            )
            processedIds.add(post.id)
            return
        }

        if (post.published == targetPublished && post.listed == targetListed && post.scheduledAt == null) {
            processedIds.add(post.id)
            return
        }

        val wasPublished = post.published
        val wasPublic = isPubliclyListed(post)
        post.scheduledAt = null
        post.modify(
            title = post.title,
            content = post.content,
            published = targetPublished,
            listed = targetListed,
        )
        if (!wasPublished && targetPublished && post.publishedAt == null) {
            post.publishedAt = clock.instant()
        }
        postRepository.save(post)
        val isPublic = isPubliclyListed(post)
        val tags =
            if (wasPublic || isPublic) {
                postTagIndexService.extractNormalizedTags(post.content)
            } else {
                emptyList()
            }
        pendingChanges.add(
            BulkVisibilityChange(
                post = post,
                wasPublished = wasPublished,
                wasPublic = wasPublic,
                isPublic = isPublic,
                tags = tags,
            ),
        )
        processedIds.add(post.id)
    }

    private fun flushBulkVisibilityChanges(
        actor: Member,
        changes: List<BulkVisibilityChange>,
        pendingSideEffects: MutableList<QueuedPostSideEffect>,
    ) {
        if (changes.isEmpty()) return
        postRepository.flush()
        postHydrationService.hydrateMembersPublishedProfileWorkspaces(changes.map { it.post.author })

        changes.forEach { change ->
            val affectsPublicRead = change.wasPublic || change.isPublic
            val scope =
                if (affectsPublicRead) {
                    PostReadCacheInvalidationScope.PublicPostModified(setOf(PostPublicChangeImpact.LISTING_VISIBILITY))
                } else if (change.wasPublished || change.post.published) {
                    PostReadCacheInvalidationScope.AdminPostListAndDetail
                } else {
                    PostReadCacheInvalidationScope.AdminPostListOnly
                }
            val beforeTags = if (change.wasPublic && !change.isPublic) change.tags else emptyList()
            val afterTags = if (change.isPublic) change.tags else emptyList()

            val command =
                PostWriteSideEffectCommand(
                    postId = change.post.id,
                    previousContent = null,
                    currentContent = null,
                    deletedContent = null,
                    beforeTags = beforeTags,
                    afterTags = afterTags,
                    cacheInvalidationScope = scope,
                    evictReason = "bulk-visibility",
                    recommendationAction = recommendationActionFor(change.isPublic),
                    seriesNames = if (affectsPublicRead) listOfNotNull(change.post.seriesName) else emptyList(),
                    clearSeriesOnPublicWrite = false,
                )
            val event =
                PostModifiedEvent(
                    UUID.randomUUID(),
                    PostDto(change.post),
                    MemberDto(actor),
                    beforeTags,
                    afterTags,
                    wasPublic = change.wasPublished,
                )
            pendingSideEffects.add(QueuedPostSideEffect(command = command, domainEvent = event))
        }
    }

    private fun flushBulkSideEffects(sideEffects: List<QueuedPostSideEffect>) {
        if (sideEffects.isEmpty()) return
        taskFacade.addAllToQueue(sideEffects.map { it.command.toTaskPayload(it.domainEvent) })

        val invalidator = postReadCacheInvalidator ?: return
        val mergedTargets = linkedSetOf<PostReadCacheInvalidationTarget>()
        val detailPostIds = linkedSetOf<Long>()
        val mergedBeforeTags = linkedSetOf<String>()
        val mergedAfterTags = linkedSetOf<String>()
        val mergedSeriesNames = linkedSetOf<String>()
        var clearSeriesOnPublicWrite = false
        var evictReason: String? = null

        sideEffects.forEach { entry ->
            val command = entry.command
            if (!command.cacheInvalidationScope.isEmpty()) {
                if (evictReason == null) {
                    evictReason = command.evictReason
                }
                mergedTargets.addAll(command.cacheInvalidationScope.targets())
                if (command.cacheInvalidationScope.evicts(PostReadCacheInvalidationTarget.DETAIL)) {
                    detailPostIds.add(command.postId)
                }
                mergedBeforeTags.addAll(command.beforeTags)
                mergedAfterTags.addAll(command.afterTags)
                mergedSeriesNames.addAll(command.seriesNames)
                if (command.clearSeriesOnPublicWrite) {
                    clearSeriesOnPublicWrite = true
                }
            }
        }

        val mergedScope = PostReadCacheInvalidationScope.fromTargets(mergedTargets)
        if (mergedScope.isEmpty()) return

        val request =
            PostReadCacheInvalidationRequest(
                postId = detailPostIds.firstOrNull(),
                postIds = detailPostIds.toList(),
                beforeTags = mergedBeforeTags.toList(),
                afterTags = mergedAfterTags.toList(),
                seriesNames = mergedSeriesNames.toList(),
                clearSeriesOnPublicWrite = clearSeriesOnPublicWrite,
                scope = mergedScope,
                evictReason = evictReason ?: "bulk-action",
            )
        val anchorPostId = detailPostIds.firstOrNull() ?: sideEffects.first().command.postId
        scheduleCacheInvalidationAfterCommit(anchorPostId) {
            invalidator.invalidate(request)
        }
    }

    private fun resolveLifecycleCacheInvalidationScope(
        published: Boolean,
        listed: Boolean,
        publicScope: PostReadCacheInvalidationScope,
    ): PostReadCacheInvalidationScope =
        when {
            published && listed -> publicScope
            published -> PostReadCacheInvalidationScope.AdminPostListAndDetail
            else -> PostReadCacheInvalidationScope.AdminPostListOnly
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

    private fun findAndHydratePublicCursorPosts(loader: () -> List<Post>): List<Post> {
        val posts = loader()
        if (posts.isEmpty()) return posts
        postHydrationService.hydratePostAttrs(posts)
        postHydrationService.hydrateMembersPublishedProfileWorkspaces(posts.map { it.author })
        return posts
    }

    private fun recommendationActionFor(isPublic: Boolean): PostRecommendationSideEffect =
        if (isPublic) PostRecommendationSideEffect.REFRESH else PostRecommendationSideEffect.EVICT

    private fun enqueuePostWriteSideEffect(
        command: PostWriteSideEffectCommand,
        domainEvent: EventPayload? = null,
    ) {
        taskFacade.addToQueue(command.toTaskPayload(domainEvent))
        invalidateReadCacheAfterCommit(command)
    }

    private fun invalidateReadCacheAfterCommit(command: PostWriteSideEffectCommand) {
        val invalidator = postReadCacheInvalidator ?: return
        if (command.cacheInvalidationScope.isEmpty()) return
        val request =
            PostReadCacheInvalidationRequest(
                postId = command.postId,
                beforeTags = command.beforeTags,
                afterTags = command.afterTags,
                seriesNames = command.seriesNames,
                clearSeriesOnPublicWrite = command.clearSeriesOnPublicWrite,
                scope = command.cacheInvalidationScope,
                evictReason = command.evictReason,
            )
        scheduleCacheInvalidationAfterCommit(command.postId) {
            invalidator.invalidate(request)
        }
    }

    private fun invalidatePublicDetailCountersAfterCommit(
        postId: Long,
        reason: String,
    ) {
        val invalidator = postReadCacheInvalidator ?: return
        scheduleCacheInvalidationAfterCommit(postId) {
            invalidator.invalidatePublicDetailCounters(postId, reason)
        }
    }

    private fun scheduleCacheInvalidationAfterCommit(
        postId: Long,
        action: () -> Unit,
    ) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(
                object : TransactionSynchronization {
                    override fun afterCommit() {
                        runImmediateCacheInvalidation(postId, action)
                    }
                },
            )
        } else {
            runImmediateCacheInvalidation(postId, action)
        }
    }

    private fun runImmediateCacheInvalidation(
        postId: Long,
        action: () -> Unit,
    ) {
        runCatching(action).onFailure { exception ->
            logger.warn(
                "Immediate post read cache invalidation failed for postId={}; async task will retry",
                postId,
                exception,
            )
        }
    }

    private fun PostWriteSideEffectCommand.toTaskPayload(domainEvent: EventPayload?): PostWriteSideEffectPayload =
        PostWriteSideEffectPayload(
            uid = postWriteSideEffectTaskUid(this, domainEvent),
            aggregateType = domainEvent?.aggregateType ?: "Post",
            aggregateId = postId,
            postId = postId,
            attachmentKeys =
                PostAttachmentObjectKeySnapshot.fromContents(
                    previousContent = previousContent,
                    currentContent = currentContent,
                    deletedContent = deletedContent,
                    preExtractedCurrentKeys = preExtractedCurrentKeys,
                ),
            beforeTags = beforeTags,
            afterTags = afterTags,
            cacheInvalidationTargets = cacheInvalidationScope.targets(),
            evictReason = evictReason,
            recommendationAction = recommendationAction,
            domainEventType = domainEvent?.javaClass?.name,
            domainEventJson = domainEvent?.let(objectMapper::writeValueAsString),
        )

    private fun postWriteSideEffectTaskUid(
        command: PostWriteSideEffectCommand,
        domainEvent: EventPayload?,
    ): UUID {
        domainEvent?.uid?.let { eventUid ->
            return UUID.nameUUIDFromBytes(
                "${PostWriteSideEffectPayload.TASK_TYPE}:$eventUid".toByteArray(StandardCharsets.UTF_8),
            )
        }

        return command.operationUid
    }

    private fun buildPublicPostChangeImpacts(
        listingVisibilityChanged: Boolean,
        titleChanged: Boolean,
        contentChanged: Boolean,
        tagChanged: Boolean,
        summaryChanged: Boolean,
    ): Set<PostPublicChangeImpact> =
        buildSet {
            if (listingVisibilityChanged) add(PostPublicChangeImpact.LISTING_VISIBILITY)
            if (titleChanged) add(PostPublicChangeImpact.TITLE)
            if (contentChanged) add(PostPublicChangeImpact.CONTENT)
            if (tagChanged) add(PostPublicChangeImpact.TAG)
            if (summaryChanged) add(PostPublicChangeImpact.SUMMARY)
        }

    private fun isPubliclyListed(post: Post): Boolean = post.published && post.listed

    private fun toDeletedSnapshotPostDto(
        snapshot: AdmDeletedPostSnapshotDto,
        beforeTags: List<String>,
    ): PostDto {
        val now = Instant.now(clock)
        return PostDto(
            id = snapshot.id,
            createdAt = now,
            modifiedAt = now,
            authorId = snapshot.authorId,
            authorName = "",
            authorUsername = "",
            authorProfileImgUrl = "",
            title = snapshot.title,
            thumbnail = null,
            summary = "",
            version = 0L,
            published = snapshot.published,
            listed = snapshot.listed,
            tempDraft = false,
            likesCount = 0,
            hitCount = 0,
            tags = beforeTags,
            category = emptyList(),
        )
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
    override fun getPostRevisionsForAdmin(postId: Long): List<PostRevisionSummaryDto> {
        if (!postRepository.existsById(postId)) {
            throw NoSuchElementException()
        }
        return postRevisionRepository?.findSummariesByPostId(postId, MAX_REVISIONS_PER_POST) ?: emptyList()
    }

    @Transactional(readOnly = true)
    override fun getPostRevisionSnapshotForAdmin(
        postId: Long,
        revisionId: Long,
    ): PostRevisionSnapshotDto {
        if (!postRepository.existsById(postId)) {
            throw NoSuchElementException()
        }
        return postRevisionRepository?.findByPostIdAndRevisionId(postId, revisionId)
            ?: throw AppException(ErrorCode.NOT_FOUND, "해당 글의 리비전을 찾을 수 없습니다.")
    }

    /**
     * 참조 구현: TryGhost/Ghost (MIT) & payloadcms/payload (MIT) — 게시글 리비전 복원 및 캐시 무효화
     */
    @Transactional
    override fun restorePostRevisionForAdmin(
        actor: Member,
        postId: Long,
        revisionId: Long,
    ): Post = restorePostRevisionForAdmin(actor, postId, revisionId, expectedVersion = null)

    @Transactional
    override fun restorePostRevisionForAdmin(
        actor: Member,
        postId: Long,
        revisionId: Long,
        expectedVersion: Long?,
    ): Post {
        val post = postRepository.findById(postId).getOrNull().getOrThrow()
        postHydrationService.hydratePostAttrs(post)
        postHydrationService.hydrateMembersPublishedProfileWorkspaces(listOf(post.author))
        val currentVersion = post.version ?: 0L
        if (expectedVersion != null) {
            verifyExpectedVersion(currentVersion, expectedVersion)
        }
        val targetRevision =
            postRevisionRepository?.findByPostIdAndRevisionId(postId, revisionId)
                ?: throw AppException(ErrorCode.NOT_FOUND, "해당 글의 리비전을 찾을 수 없습니다.")

        val beforeState = captureRevisionRestoreBeforeState(post)
        val afterState = applyRestoredRevisionContent(post, targetRevision, expectedVersion, currentVersion)
        enqueueRevisionRestoreSideEffects(actor, post, beforeState, afterState)

        logger.info("post_revision_restore_completed postId={} revisionId={} actorId={}", post.id, revisionId, actor.id)
        return post
    }

    private fun verifyExpectedVersion(
        currentVersion: Long,
        expectedVersion: Long,
    ) {
        if (expectedVersion != currentVersion) {
            throw AppException(ErrorCode.POST_CONCURRENT_EDIT, "다른 세션에서 이미 수정되었습니다. 최신 글을 다시 불러온 뒤 수정해주세요.")
        }
    }

    private fun captureRevisionRestoreBeforeState(post: Post): RevisionRestoreBeforeState =
        RevisionRestoreBeforeState(
            title = post.title,
            content = post.content,
            contentHtml = post.contentHtml,
            contentHtmlHash = post.contentHtmlHash,
            contentHtmlSanitizerPolicyVersion = post.contentHtmlSanitizerPolicyVersion,
            contentHtmlTrustState = post.contentHtmlTrustState,
            summaryText = post.summaryText,
            summarySource = post.summarySource,
            wasPublic = isPubliclyListed(post),
            wasPublished = post.published,
            tags = postTagIndexService.extractNormalizedTags(post.content),
        )

    private fun applyRestoredRevisionContent(
        post: Post,
        targetRevision: PostRevisionSnapshotDto,
        expectedVersion: Long?,
        currentVersion: Long,
    ): RevisionRestoreAfterState {
        val thumbnail = PostPreviewExtractor.extractThumbnail(targetRevision.content)
        val restoredHtmlTrust = HtmlContentSanitizer.sanitizeForPersistence(null)
        try {
            post.modify(
                title = targetRevision.title,
                content = targetRevision.content,
                contentHtml = restoredHtmlTrust.contentHtml,
                contentHtmlHash = restoredHtmlTrust.contentHtmlHash,
                contentHtmlSanitizerPolicyVersion = restoredHtmlTrust.contentHtmlSanitizerPolicyVersion,
                contentHtmlTrustState = restoredHtmlTrust.contentHtmlTrustState,
                thumbnail = thumbnail,
            )
            applyRestoredRevisionSummary(post, targetRevision)
            postRepository.flush()
            val afterTags = postTagIndexService.syncPostTags(post)
            val currentAttachmentKeys = UploadedFileUrlCodec.extractPartitionedObjectKeysFromContent(post.content)
            postRepository.syncImageReferences(post.id, currentAttachmentKeys.allKeys())
            recordPostRevision(post)
            return RevisionRestoreAfterState(
                tags = afterTags,
                attachmentKeys = currentAttachmentKeys,
            )
        } catch (exception: ObjectOptimisticLockingFailureException) {
            logger.warn(
                "post_revision_restore_optimistic_lock_conflict postId={} expectedVersion={} currentVersion={}",
                post.id,
                expectedVersion,
                currentVersion,
                exception,
            )
            throw AppException(ErrorCode.POST_CONCURRENT_EDIT, "다른 세션에서 이미 수정되었습니다. 최신 글을 다시 불러온 뒤 수정해주세요.")
        }
    }

    private fun enqueueRevisionRestoreSideEffects(
        actor: Member,
        post: Post,
        beforeState: RevisionRestoreBeforeState,
        afterState: RevisionRestoreAfterState,
    ) {
        val isPublic = isPubliclyListed(post)
        val contentHtmlChanged =
            beforeState.contentHtml != post.contentHtml ||
                beforeState.contentHtmlHash != post.contentHtmlHash ||
                beforeState.contentHtmlSanitizerPolicyVersion != post.contentHtmlSanitizerPolicyVersion ||
                beforeState.contentHtmlTrustState != post.contentHtmlTrustState
        val cacheInvalidationScope =
            if (beforeState.wasPublic || isPublic) {
                PostReadCacheInvalidationScope.PublicPostModified(
                    buildPublicPostChangeImpacts(
                        listingVisibilityChanged = beforeState.wasPublic != isPublic,
                        titleChanged = beforeState.title != post.title,
                        contentChanged = beforeState.content != post.content || contentHtmlChanged,
                        tagChanged = beforeState.tags != afterState.tags,
                        summaryChanged =
                            beforeState.summaryText != post.summaryText || beforeState.summarySource != post.summarySource,
                    ),
                )
            } else if (beforeState.wasPublished || post.published) {
                PostReadCacheInvalidationScope.AdminPostListAndDetail
            } else {
                PostReadCacheInvalidationScope.AdminPostListOnly
            }
        enqueuePostWriteSideEffect(
            PostWriteSideEffectCommand(
                postId = post.id,
                previousContent = beforeState.content,
                currentContent = post.content,
                deletedContent = null,
                beforeTags = beforeState.tags,
                afterTags = afterState.tags,
                cacheInvalidationScope = cacheInvalidationScope,
                evictReason = "restore-revision",
                recommendationAction = recommendationActionFor(isPublic),
                preExtractedCurrentKeys = afterState.attachmentKeys,
                seriesNames = if (beforeState.wasPublic || isPublic) listOfNotNull(post.seriesName) else emptyList(),
                clearSeriesOnPublicWrite = false,
            ),
            PostModifiedEvent(
                UUID.randomUUID(),
                PostDto(post),
                MemberDto(actor),
                beforeState.tags,
                afterState.tags,
                wasPublic = beforeState.wasPublished,
            ),
        )
    }

    private data class RevisionRestoreBeforeState(
        val title: String,
        val content: String,
        val contentHtml: String?,
        val contentHtmlHash: String?,
        val contentHtmlSanitizerPolicyVersion: String?,
        val contentHtmlTrustState: ContentHtmlTrustState?,
        val summaryText: String?,
        val summarySource: PostSummarySource,
        val wasPublic: Boolean,
        val wasPublished: Boolean,
        val tags: List<String>,
    )

    private data class RevisionRestoreAfterState(
        val tags: List<String>,
        val attachmentKeys: UploadedFileUrlCodec.PartitionedObjectKeys,
    )

    private fun recordPostRevision(post: Post) {
        postRevisionRepository?.appendAndTrimRevisions(
            postId = post.id,
            authorId = post.author.id,
            title = post.title,
            content = post.content,
            summaryText = post.summaryText,
            maxRevisionsPerPost = MAX_REVISIONS_PER_POST,
        )
    }

    private fun applyRestoredRevisionSummary(
        post: Post,
        revision: PostRevisionSnapshotDto,
    ) {
        val restoredSummary = revision.summaryText
        val auto = PostSummaryResolver.resolveAutomatic(revision.title, revision.content)
        if (restoredSummary.isNullOrBlank()) {
            post.updateCanonicalSummary(
                text = "",
                source = PostSummarySource.NONE,
                contentHash = auto.contentHash,
                algorithmVersion = PostSummaryResolver.ALGORITHM_VERSION,
                generatedAt = null,
            )
            return
        }
        if (auto.text == restoredSummary) {
            post.applyResolvedSummary(auto)
        } else {
            post.applyResolvedSummary(PostSummaryResolver.resolveManual(revision.content, restoredSummary))
        }
    }

    private fun toDeletedSnapshotActorDto(authorId: Long): MemberDto {
        val now = Instant.now(clock)
        return MemberDto(
            id = authorId,
            createdAt = now,
            modifiedAt = now,
            isAdmin = true,
            name = "admin",
        )
    }

    companion object {
        // 임의·조정 가능 값: 게시글당 보관할 최대 리비전 수로 실측 근거 없이 복원 이력과 DB 용량 균형으로 정했다.
        private const val MAX_REVISIONS_PER_POST = 20
    }
}
