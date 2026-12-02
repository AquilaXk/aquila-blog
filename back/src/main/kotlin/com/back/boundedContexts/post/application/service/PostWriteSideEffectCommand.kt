package com.back.boundedContexts.post.application.service

import com.back.global.storage.application.UploadedFileUrlCodec
import com.back.global.task.annotation.Task
import com.back.global.task.annotation.TaskPayloadSensitivity
import com.back.global.task.application.TaskFacade
import com.back.standard.dto.EventPayload
import com.back.standard.dto.TaskPayload
import org.slf4j.Logger
import org.springframework.transaction.support.TransactionSynchronization
import org.springframework.transaction.support.TransactionSynchronizationManager
import tools.jackson.databind.ObjectMapper
import java.nio.charset.StandardCharsets
import java.util.UUID

@Task(
    type = PostWriteSideEffectPayload.TASK_TYPE,
    schemaVersion = 2,
    sensitivity = TaskPayloadSensitivity.PERSONAL,
    label = "게시글 쓰기 후속 작업",
    maxRetries = 5,
    baseDelaySeconds = 10,
    backoffMultiplier = 2.0,
    maxDelaySeconds = 300,
)
data class PostWriteSideEffectPayload(
    override val uid: UUID,
    override val aggregateType: String,
    override val aggregateId: Long,
    val postId: Long,
    val attachmentKeys: PostAttachmentObjectKeySnapshot,
    val beforeTags: List<String>,
    val afterTags: List<String>,
    val cacheInvalidationTargets: Set<PostReadCacheInvalidationTarget>,
    val evictReason: String,
    val recommendationAction: PostRecommendationSideEffect = PostRecommendationSideEffect.NONE,
    val domainEventType: String?,
    val domainEventJson: String?,
) : TaskPayload {
    companion object {
        const val TASK_TYPE = "post.write.side-effect"
    }
}

enum class PostAttachmentTaskAction {
    NONE,
    SYNC,
    DELETE,
}

data class PostAttachmentObjectKeySnapshot(
    val action: PostAttachmentTaskAction,
    val currentImageObjectKeys: List<String>,
    val previousImageObjectKeys: List<String>,
    val currentFileObjectKeys: List<String>,
    val previousFileObjectKeys: List<String>,
    val deletedImageObjectKeys: List<String>,
    val deletedFileObjectKeys: List<String>,
) {
    companion object {
        fun fromContents(
            previousContent: String?,
            currentContent: String?,
            deletedContent: String?,
            preExtractedCurrentKeys: UploadedFileUrlCodec.PartitionedObjectKeys? = null,
        ): PostAttachmentObjectKeySnapshot {
            check(currentContent == null || deletedContent == null) {
                "Post attachment task cannot sync and delete in one payload"
            }
            val currentKeys =
                if (currentContent == null) {
                    null
                } else {
                    preExtractedCurrentKeys ?: UploadedFileUrlCodec.extractPartitionedObjectKeysFromContent(currentContent)
                }
            val previousKeys = previousContent?.let(UploadedFileUrlCodec::extractPartitionedObjectKeysFromContent)
            val deletedKeys = deletedContent?.let(UploadedFileUrlCodec::extractPartitionedObjectKeysFromContent)
            return PostAttachmentObjectKeySnapshot(
                action =
                    when {
                        currentContent != null -> PostAttachmentTaskAction.SYNC
                        deletedContent != null -> PostAttachmentTaskAction.DELETE
                        else -> PostAttachmentTaskAction.NONE
                    },
                currentImageObjectKeys = currentKeys?.imageKeys?.sorted().orEmpty(),
                previousImageObjectKeys = previousKeys?.imageKeys?.sorted().orEmpty(),
                currentFileObjectKeys = currentKeys?.fileKeys?.sorted().orEmpty(),
                previousFileObjectKeys = previousKeys?.fileKeys?.sorted().orEmpty(),
                deletedImageObjectKeys = deletedKeys?.imageKeys?.sorted().orEmpty(),
                deletedFileObjectKeys = deletedKeys?.fileKeys?.sorted().orEmpty(),
            )
        }
    }
}

internal data class PostWriteSideEffectCommand(
    val postId: Long,
    val previousContent: String?,
    val currentContent: String?,
    val deletedContent: String?,
    val beforeTags: List<String>,
    val afterTags: List<String>,
    val cacheInvalidationScope: PostReadCacheInvalidationScope,
    val evictReason: String,
    val recommendationAction: PostRecommendationSideEffect = PostRecommendationSideEffect.NONE,
    val operationUid: UUID = UUID.randomUUID(),
    val preExtractedCurrentKeys: UploadedFileUrlCodec.PartitionedObjectKeys? = null,
    val seriesNames: List<String> = emptyList(),
    val clearSeriesOnPublicWrite: Boolean = true,
) {
    fun toTaskPayload(
        domainEvent: EventPayload?,
        objectMapper: ObjectMapper,
    ): PostWriteSideEffectPayload =
        PostWriteSideEffectPayload(
            uid = taskUid(domainEvent),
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

    private fun taskUid(domainEvent: EventPayload?): UUID {
        domainEvent?.uid?.let { eventUid ->
            return UUID.nameUUIDFromBytes(
                "${PostWriteSideEffectPayload.TASK_TYPE}:$eventUid".toByteArray(StandardCharsets.UTF_8),
            )
        }
        return operationUid
    }
}

internal class QueuedPostSideEffect(
    val command: PostWriteSideEffectCommand,
    val domainEvent: EventPayload?,
)

internal class PostWriteSideEffectDispatcher(
    private val taskFacade: TaskFacade,
    private val objectMapper: ObjectMapper,
    private val postReadCacheInvalidator: PostReadCacheInvalidator?,
    private val logger: Logger,
) {
    fun enqueue(
        command: PostWriteSideEffectCommand,
        domainEvent: EventPayload?,
    ) {
        taskFacade.addToQueue(command.toTaskPayload(domainEvent, objectMapper))
        invalidateReadCacheAfterCommit(command)
    }

    fun invalidatePublicDetailCountersAfterCommit(
        postId: Long,
        reason: String,
    ) {
        val invalidator = postReadCacheInvalidator ?: return
        scheduleCacheInvalidationAfterCommit(postId) {
            invalidator.invalidatePublicDetailCounters(postId, reason)
        }
    }

    fun scheduleCacheInvalidationAfterCommit(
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
}

enum class PostRecommendationSideEffect {
    REFRESH,
    EVICT,
    NONE,
}

enum class PostReadCacheInvalidationTarget {
    ADMIN_POSTS_FIRST_PAGE,
    HOT_READ_PAGES,
    SEARCH_FIRST_PAGE,
    IMPACTED_TAG_PAGES,
    PUBLIC_TAGS,
    DETAIL,
}

internal enum class PostPublicChangeImpact {
    LISTING_VISIBILITY,
    TITLE,
    CONTENT,
    TAG,
    SUMMARY,
    SLUG,
}

internal sealed class PostReadCacheInvalidationScope(
    private val targetSet: Set<PostReadCacheInvalidationTarget>,
) {
    data object None : PostReadCacheInvalidationScope(emptySet())

    data object PublicPostCreated : PostReadCacheInvalidationScope(ALL_PUBLIC_READ_TARGETS)

    data object PublicPostDeleted : PostReadCacheInvalidationScope(ALL_PUBLIC_READ_TARGETS)

    data object PublicPostRestored : PostReadCacheInvalidationScope(ALL_PUBLIC_READ_TARGETS)

    data object PublicPostHardDeleted : PostReadCacheInvalidationScope(ALL_PUBLIC_READ_TARGETS)

    data object DetailOnly : PostReadCacheInvalidationScope(setOf(PostReadCacheInvalidationTarget.DETAIL))

    data object AdminPostListOnly : PostReadCacheInvalidationScope(setOf(PostReadCacheInvalidationTarget.ADMIN_POSTS_FIRST_PAGE))

    data object AdminPostListAndDetail : PostReadCacheInvalidationScope(
        setOf(PostReadCacheInvalidationTarget.ADMIN_POSTS_FIRST_PAGE, PostReadCacheInvalidationTarget.DETAIL),
    )

    class PublicPostModified(
        impacts: Set<PostPublicChangeImpact>,
    ) : PostReadCacheInvalidationScope(targetsForModifiedPublicPost(impacts))

    private class Explicit(
        targets: Set<PostReadCacheInvalidationTarget>,
    ) : PostReadCacheInvalidationScope(targets)

    fun targets(): Set<PostReadCacheInvalidationTarget> = targetSet

    fun evicts(target: PostReadCacheInvalidationTarget): Boolean = target in targetSet

    fun isEmpty(): Boolean = targetSet.isEmpty()

    companion object {
        private val ALL_PUBLIC_READ_TARGETS = PostReadCacheInvalidationTarget.entries.toSet()

        fun fromTargets(targets: Set<PostReadCacheInvalidationTarget>): PostReadCacheInvalidationScope =
            if (targets.isEmpty()) {
                None
            } else {
                Explicit(targets)
            }

        fun forLifecycle(
            published: Boolean,
            listed: Boolean,
            publicScope: PostReadCacheInvalidationScope,
        ): PostReadCacheInvalidationScope =
            when {
                published && listed -> publicScope
                published -> AdminPostListAndDetail
                else -> AdminPostListOnly
            }

        fun buildPublicPostChangeImpacts(
            listingVisibilityChanged: Boolean,
            titleChanged: Boolean,
            contentChanged: Boolean,
            tagChanged: Boolean,
            summaryChanged: Boolean,
            slugChanged: Boolean = false,
        ): Set<PostPublicChangeImpact> =
            buildSet {
                if (listingVisibilityChanged) add(PostPublicChangeImpact.LISTING_VISIBILITY)
                if (titleChanged) add(PostPublicChangeImpact.TITLE)
                if (contentChanged) add(PostPublicChangeImpact.CONTENT)
                if (tagChanged) add(PostPublicChangeImpact.TAG)
                if (summaryChanged) add(PostPublicChangeImpact.SUMMARY)
                if (slugChanged) add(PostPublicChangeImpact.SLUG)
            }

        private fun targetsForModifiedPublicPost(impacts: Set<PostPublicChangeImpact>): Set<PostReadCacheInvalidationTarget> =
            buildSet {
                add(PostReadCacheInvalidationTarget.ADMIN_POSTS_FIRST_PAGE)
                add(PostReadCacheInvalidationTarget.HOT_READ_PAGES)
                for (impact in impacts) {
                    when (impact) {
                        PostPublicChangeImpact.LISTING_VISIBILITY -> {
                            add(PostReadCacheInvalidationTarget.SEARCH_FIRST_PAGE)
                            add(PostReadCacheInvalidationTarget.IMPACTED_TAG_PAGES)
                            add(PostReadCacheInvalidationTarget.PUBLIC_TAGS)
                            add(PostReadCacheInvalidationTarget.DETAIL)
                        }
                        PostPublicChangeImpact.TITLE,
                        PostPublicChangeImpact.CONTENT,
                        PostPublicChangeImpact.SUMMARY,
                        PostPublicChangeImpact.SLUG,
                        -> {
                            add(PostReadCacheInvalidationTarget.SEARCH_FIRST_PAGE)
                            add(PostReadCacheInvalidationTarget.IMPACTED_TAG_PAGES)
                            add(PostReadCacheInvalidationTarget.DETAIL)
                        }
                        PostPublicChangeImpact.TAG -> {
                            add(PostReadCacheInvalidationTarget.SEARCH_FIRST_PAGE)
                            add(PostReadCacheInvalidationTarget.IMPACTED_TAG_PAGES)
                            add(PostReadCacheInvalidationTarget.PUBLIC_TAGS)
                        }
                    }
                }
            }
    }
}
