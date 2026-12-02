package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.member.dto.MemberDto
import com.back.boundedContexts.post.application.port.output.PostRepositoryPort
import com.back.boundedContexts.post.application.port.output.PostSlugHistoryRepositoryPort
import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.dto.AdmPostBulkActionResBody
import com.back.boundedContexts.post.dto.AdmPostBulkActionType
import com.back.boundedContexts.post.dto.PostDto
import com.back.boundedContexts.post.event.PostModifiedEvent
import com.back.global.task.application.TaskFacade
import tools.jackson.databind.ObjectMapper
import java.time.Clock
import java.util.UUID

/**
 * 참조 구현: apache/answer (Apache-2.0), TryGhost/Ghost (MIT)
 * 관리자 글 일괄 처리(벌크 액션). 중복 ID를 순서대로 distinct 처리하고 커밋 후 캐시 무효화를 단일 배치로 병합한다.
 */
internal class PostAdminBulkApplicationService(
    private val postRepository: PostRepositoryPort,
    private val taskFacade: TaskFacade,
    private val objectMapper: ObjectMapper,
    private val postHydrationService: PostHydrationService,
    private val postTagIndexService: PostTagIndexService,
    private val postTempDraftService: PostTempDraftService,
    private val deletedLifecycleService: PostDeletedLifecycleApplicationService,
    private val sideEffectDispatcher: PostWriteSideEffectDispatcher,
    private val postReadCacheInvalidator: PostReadCacheInvalidator?,
    private val clock: Clock,
    private val postSlugHistoryRepository: PostSlugHistoryRepositoryPort? = null,
    private val publishTempDraft: (actor: Member, post: Post, published: Boolean, listed: Boolean) -> Unit,
) {
    private val slugAssignmentSupport = PostSlugAssignmentSupport(postSlugHistoryRepository)

    private class BulkVisibilityChange(
        val post: Post,
        val wasPublished: Boolean,
        val wasPublic: Boolean,
        val isPublic: Boolean,
        val tags: List<String>,
    )

    fun bulkActionForAdmin(
        actor: Member,
        ids: List<Long>,
        action: AdmPostBulkActionType,
    ): AdmPostBulkActionResBody {
        val distinctIds = ids.distinct()
        if (distinctIds.isEmpty()) {
            return AdmPostBulkActionResBody(
                processedCount = 0,
                ids = emptyList(),
            )
        }
        val processedIds = mutableListOf<Long>()
        val pendingVisibilityChanges = mutableListOf<BulkVisibilityChange>()
        val pendingSideEffects = mutableListOf<QueuedPostSideEffect>()
        val activePostsById =
            when (action) {
                AdmPostBulkActionType.DELETE,
                AdmPostBulkActionType.PUBLISH_LISTED,
                AdmPostBulkActionType.PUBLISH_UNLISTED,
                AdmPostBulkActionType.UNPUBLISH_PRIVATE,
                -> postRepository.findAllByIds(distinctIds).associateBy { it.id }
                AdmPostBulkActionType.RESTORE,
                AdmPostBulkActionType.HARD_DELETE,
                -> emptyMap()
            }
        val deletedSnapshotsById =
            when (action) {
                AdmPostBulkActionType.RESTORE,
                AdmPostBulkActionType.HARD_DELETE,
                -> postRepository.findDeletedSnapshotsByIds(distinctIds)
                AdmPostBulkActionType.DELETE,
                AdmPostBulkActionType.PUBLISH_LISTED,
                AdmPostBulkActionType.PUBLISH_UNLISTED,
                AdmPostBulkActionType.UNPUBLISH_PRIVATE,
                -> emptyMap()
            }

        if (activePostsById.isNotEmpty()) {
            val activePosts = activePostsById.values.toList()
            postHydrationService.hydratePostAttrs(activePosts)
            postHydrationService.hydrateMembersPublishedProfileWorkspaces(activePosts.map { it.author })
        }

        when (action) {
            AdmPostBulkActionType.DELETE -> {
                for (id in distinctIds) {
                    val post = activePostsById[id]
                    if (post != null && post.deletedAt == null) {
                        pendingSideEffects.add(deletedLifecycleService.performSoftDelete(post, actor))
                        processedIds.add(id)
                    }
                }
            }
            AdmPostBulkActionType.RESTORE -> {
                val targetSnapshots = distinctIds.mapNotNull(deletedSnapshotsById::get)
                val restoredResults = deletedLifecycleService.restoreDeletedPostsBySnapshots(targetSnapshots, useBatchLookup = true)
                restoredResults.forEach { result ->
                    pendingSideEffects.add(result.sideEffect)
                    processedIds.add(result.post.id)
                }
            }
            AdmPostBulkActionType.HARD_DELETE -> {
                for (id in distinctIds) {
                    val snapshot = deletedSnapshotsById[id]
                    if (snapshot != null) {
                        pendingSideEffects.add(deletedLifecycleService.performHardDeleteBySnapshot(snapshot))
                        processedIds.add(id)
                    }
                }
            }
            AdmPostBulkActionType.PUBLISH_LISTED -> {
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
            AdmPostBulkActionType.PUBLISH_UNLISTED -> {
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
            AdmPostBulkActionType.UNPUBLISH_PRIVATE -> {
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

        return AdmPostBulkActionResBody(
            processedCount = processedIds.size,
            ids = processedIds,
        )
    }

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
            publishTempDraft(actor, post, targetPublished, targetListed)
            processedIds.add(post.id)
            return
        }

        if (post.published == targetPublished && post.listed == targetListed && post.scheduledAt == null) {
            processedIds.add(post.id)
            return
        }

        val wasPublished = post.published
        val wasPublic = post.published && post.listed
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
        if (targetPublished) {
            slugAssignmentSupport.ensureSlugBeforePublish(post)
        }
        postRepository.save(post)
        val isPublic = post.published && post.listed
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
                    recommendationAction = PostRecommendationSideEffect.NONE,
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
        taskFacade.addAllToQueue(sideEffects.map { it.command.toTaskPayload(it.domainEvent, objectMapper) })

        val invalidator = postReadCacheInvalidator ?: return
        val mergedTargets = linkedSetOf<PostReadCacheInvalidationTarget>()
        val detailPostIds = linkedSetOf<Long>()
        val mergedBeforeTags = linkedSetOf<String>()
        val mergedAfterTags = linkedSetOf<String>()
        val mergedSeriesNames = linkedSetOf<String>()
        var clearSeriesOnPublicWrite = false
        val evictReason = sideEffects.first().command.evictReason

        sideEffects.forEach { entry ->
            val command = entry.command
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

        val mergedScope = PostReadCacheInvalidationScope.fromTargets(mergedTargets)
        val request =
            PostReadCacheInvalidationRequest(
                postId = detailPostIds.firstOrNull(),
                postIds = detailPostIds.toList(),
                beforeTags = mergedBeforeTags.toList(),
                afterTags = mergedAfterTags.toList(),
                seriesNames = mergedSeriesNames.toList(),
                clearSeriesOnPublicWrite = clearSeriesOnPublicWrite,
                scope = mergedScope,
                evictReason = evictReason,
            )
        val anchorPostId = detailPostIds.firstOrNull() ?: sideEffects.first().command.postId
        sideEffectDispatcher.scheduleCacheInvalidationAfterCommit(anchorPostId) {
            invalidator.invalidate(request)
        }
    }
}
