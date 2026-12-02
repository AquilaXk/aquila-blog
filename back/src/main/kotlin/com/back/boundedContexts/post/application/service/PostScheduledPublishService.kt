package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.member.dto.MemberDto
import com.back.boundedContexts.post.application.port.input.PostScheduledPublishUseCase
import com.back.boundedContexts.post.application.port.output.PostRepositoryPort
import com.back.boundedContexts.post.application.port.output.PostRevisionRepositoryPort
import com.back.boundedContexts.post.application.port.output.PostSlugHistoryRepositoryPort
import com.back.boundedContexts.post.dto.PostDto
import com.back.boundedContexts.post.event.PostWrittenEvent
import com.back.global.storage.application.UploadedFileUrlCodec
import com.back.global.task.application.TaskFacade
import org.slf4j.LoggerFactory
import org.springframework.dao.DataIntegrityViolationException
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.transaction.support.TransactionSynchronization
import org.springframework.transaction.support.TransactionSynchronizationManager
import tools.jackson.databind.ObjectMapper
import java.nio.charset.StandardCharsets
import java.time.Clock
import java.time.Instant
import java.util.UUID

@Service
class PostScheduledPublishExecutor(
    private val postRepository: PostRepositoryPort,
    private val postTempDraftService: PostTempDraftService,
    private val postTagIndexService: PostTagIndexService,
    private val postHydrationService: PostHydrationService,
    private val taskFacade: TaskFacade,
    private val objectMapper: ObjectMapper,
    private val postReadCacheInvalidator: PostReadCacheInvalidator? = null,
    private val postRevisionRepository: PostRevisionRepositoryPort? = null,
    private val postSlugHistoryRepository: PostSlugHistoryRepositoryPort? = null,
) {
    private val logger = LoggerFactory.getLogger(PostScheduledPublishExecutor::class.java)
    private val slugAssignmentSupport = PostSlugAssignmentSupport(postSlugHistoryRepository)

    @Transactional
    fun publishDuePost(
        postId: Long,
        now: Instant,
    ): Boolean {
        val post = postRepository.findByIdForUpdate(postId).orElse(null) ?: return false
        val scheduledAt = post.scheduledAt ?: return false
        if (post.deletedAt != null || post.published || postTempDraftService.isTempDraft(post) || scheduledAt.isAfter(now)) {
            return false
        }

        postHydrationService.hydratePostAttrs(post)
        postHydrationService.hydrateMembersPublishedProfileWorkspaces(listOf(post.author))

        post.published = true
        post.isTempDraft = false
        post.scheduledAt = null
        if (post.publishedAt == null) {
            post.publishedAt = now
        }
        slugAssignmentSupport.ensureSlugBeforePublish(post)
        postRepository.flush()

        val afterTags = postTagIndexService.syncPostTags(post)
        val currentAttachmentKeys = UploadedFileUrlCodec.extractPartitionedObjectKeysFromContent(post.content)
        postRepository.syncImageReferences(post.id, currentAttachmentKeys.allKeys())
        postRevisionRepository?.appendAndTrimRevisions(
            postId = post.id,
            authorId = post.author.id,
            title = post.title,
            content = post.content,
            summaryText = post.summaryText,
            maxRevisionsPerPost = MAX_REVISIONS_PER_POST,
        )

        val isPublic = post.published && post.listed
        val cacheInvalidationScope =
            if (isPublic) {
                PostReadCacheInvalidationScope.PublicPostCreated
            } else {
                PostReadCacheInvalidationScope.AdminPostListAndDetail
            }

        val domainEvent =
            PostWrittenEvent(
                uid = UUID.randomUUID(),
                postDto = PostDto(post),
                actorDto = MemberDto(post.author),
                beforeTags = emptyList(),
                afterTags = afterTags,
            )
        val command =
            PostWriteSideEffectCommand(
                postId = post.id,
                previousContent = null,
                currentContent = post.content,
                deletedContent = null,
                beforeTags = emptyList(),
                afterTags = afterTags,
                cacheInvalidationScope = cacheInvalidationScope,
                evictReason = "scheduled-publish",
                recommendationAction = PostRecommendationSideEffect.NONE,
                preExtractedCurrentKeys = currentAttachmentKeys,
            )
        val taskUid =
            UUID.nameUUIDFromBytes(
                "${PostWriteSideEffectPayload.TASK_TYPE}:${domainEvent.uid}".toByteArray(StandardCharsets.UTF_8),
            )
        taskFacade.addToQueue(
            PostWriteSideEffectPayload(
                uid = taskUid,
                aggregateType = domainEvent.aggregateType,
                aggregateId = post.id,
                postId = post.id,
                attachmentKeys =
                    PostAttachmentObjectKeySnapshot.fromContents(
                        previousContent = null,
                        currentContent = post.content,
                        deletedContent = null,
                        preExtractedCurrentKeys = currentAttachmentKeys,
                    ),
                beforeTags = emptyList(),
                afterTags = afterTags,
                cacheInvalidationTargets = command.cacheInvalidationScope.targets(),
                evictReason = command.evictReason,
                recommendationAction = command.recommendationAction,
                domainEventType = domainEvent.javaClass.name,
                domainEventJson = objectMapper.writeValueAsString(domainEvent),
            ),
        )
        invalidateCacheAfterCommit(post.id, afterTags, post.seriesName, cacheInvalidationScope)
        logger.info("scheduled_post_published postId={} scheduledAt={}", post.id, scheduledAt)
        return true
    }

    private fun invalidateCacheAfterCommit(
        postId: Long,
        afterTags: List<String>,
        seriesName: String?,
        scope: PostReadCacheInvalidationScope,
    ) {
        val invalidator = postReadCacheInvalidator ?: return
        val request =
            PostReadCacheInvalidationRequest(
                postId = postId,
                beforeTags = emptyList(),
                afterTags = afterTags,
                seriesNames = listOfNotNull(seriesName),
                clearSeriesOnPublicWrite = false,
                scope = scope,
                evictReason = "scheduled-publish",
            )
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(
                object : TransactionSynchronization {
                    override fun afterCommit() {
                        runCatching { invalidator.invalidate(request) }
                            .onFailure { logger.warn("Scheduled publish cache invalidation failed for postId={}", postId, it) }
                    }
                },
            )
        } else {
            runCatching { invalidator.invalidate(request) }
                .onFailure { logger.warn("Scheduled publish cache invalidation failed for postId={}", postId, it) }
        }
    }

    companion object {
        private const val MAX_REVISIONS_PER_POST = 20
    }
}

@Service
class PostScheduledPublishService(
    private val postRepository: PostRepositoryPort,
    private val scheduledPublishExecutor: PostScheduledPublishExecutor,
    private val clock: Clock = Clock.systemUTC(),
) : PostScheduledPublishUseCase {
    private val logger = LoggerFactory.getLogger(PostScheduledPublishService::class.java)

    override fun publishDueScheduledPosts(
        now: Instant?,
        batchSize: Int,
    ): Int {
        val effectiveNow = now ?: clock.instant()
        val safeBatch = batchSize.coerceIn(1, 100)
        val dueIds = postRepository.findDueScheduledDraftIds(effectiveNow, safeBatch)
        var publishedCount = 0
        for (postId in dueIds) {
            val ok = publishDuePostWithSlugRetry(postId, effectiveNow)
            if (ok) publishedCount += 1
        }
        return publishedCount
    }

    private fun publishDuePostWithSlugRetry(
        postId: Long,
        now: Instant,
    ): Boolean {
        var attempt = 1
        while (true) {
            try {
                return scheduledPublishExecutor.publishDuePost(postId, now)
            } catch (ex: DataIntegrityViolationException) {
                if (!PostSlugConflictRetry.isSlugUniqueConstraintViolation(ex) || attempt >= MAX_SLUG_RETRY_ATTEMPTS) {
                    logger.warn("Failed to publish scheduled post postId={}", postId, ex)
                    return false
                }
                logger.warn("scheduled_post_slug_conflict_retry postId={} attempt={}", postId, attempt, ex)
                attempt += 1
            } catch (ex: Exception) {
                logger.warn("Failed to publish scheduled post postId={}", postId, ex)
                return false
            }
        }
    }

    companion object {
        // 임의·조정 가능 값: 예약 발행 시 슬러그 유니크 제약 충돌 재시도 상한이다.
        private const val MAX_SLUG_RETRY_ATTEMPTS = 5
    }
}
