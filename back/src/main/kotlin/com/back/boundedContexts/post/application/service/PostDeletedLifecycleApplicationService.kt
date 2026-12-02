package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.member.dto.MemberDto
import com.back.boundedContexts.post.application.port.output.PostRepositoryPort
import com.back.boundedContexts.post.application.port.output.PostRevisionRepositoryPort
import com.back.boundedContexts.post.application.port.output.PostSlugHistoryRepositoryPort
import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.dto.AdmDeletedPostDto
import com.back.boundedContexts.post.dto.AdmDeletedPostSnapshotDto
import com.back.boundedContexts.post.dto.PostDto
import com.back.boundedContexts.post.event.PostDeletedEvent
import com.back.boundedContexts.post.event.PostModifiedEvent
import com.back.global.exception.application.AppException
import com.back.global.exception.application.ErrorCode
import com.back.global.storage.application.UploadedFileRetentionService
import com.back.global.storage.application.UploadedFileUrlCodec
import com.back.standard.dto.page.PagedResult
import com.back.standard.extensions.getOrThrow
import org.slf4j.Logger
import java.time.Clock
import java.time.Instant
import java.util.UUID
import kotlin.jvm.optionals.getOrNull

/**
 * 게시글 soft delete·휴지통 조회·복원·영구삭제 생명주기 관리.
 */
internal class PostDeletedLifecycleApplicationService(
    private val postRepository: PostRepositoryPort,
    private val uploadedFileRetentionService: UploadedFileRetentionService,
    private val postHydrationService: PostHydrationService,
    private val postCounterService: PostCounterService,
    private val postTagIndexService: PostTagIndexService,
    private val postTempDraftService: PostTempDraftService,
    private val postRevisionRepository: PostRevisionRepositoryPort?,
    private val sideEffectDispatcher: PostWriteSideEffectDispatcher,
    private val clock: Clock,
    private val logger: Logger,
    private val postSlugHistoryRepository: PostSlugHistoryRepositoryPort? = null,
) {
    private val slugAssignmentSupport = PostSlugAssignmentSupport(postSlugHistoryRepository)

    class RestoredPostResult(
        val post: Post,
        val sideEffect: QueuedPostSideEffect,
    )

    fun deleteById(
        id: Long,
        actor: Member,
    ) {
        val post = postRepository.findByIdForUpdate(id).getOrNull().getOrThrow()
        delete(post, actor)
    }

    fun delete(
        post: Post,
        actor: Member,
    ) {
        val sideEffect = performSoftDelete(post, actor)
        sideEffectDispatcher.enqueue(sideEffect.command, sideEffect.domainEvent)
        logger.info("post_delete_completed postId={} actorId={}", post.id, actor.id)
    }

    fun performSoftDelete(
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

        val wasPublic = post.published && post.listed
        val command =
            PostWriteSideEffectCommand(
                postId = post.id,
                previousContent = null,
                currentContent = null,
                deletedContent = deletedPostContent,
                beforeTags = beforeTags,
                afterTags = emptyList(),
                cacheInvalidationScope =
                    PostReadCacheInvalidationScope.forLifecycle(
                        published = post.published,
                        listed = post.listed,
                        publicScope = PostReadCacheInvalidationScope.PublicPostDeleted,
                    ),
                evictReason = "soft-delete",
                recommendationAction = PostRecommendationSideEffect.NONE,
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

    fun findDeletedPagedByKwForAdmin(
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

    fun restoreDeletedByIdForAdmin(id: Long): Post {
        val snapshot =
            postRepository.findDeletedSnapshotById(id)
                ?: throw AppException(ErrorCode.NOT_FOUND, "해당 글을 찾을 수 없습니다.")
        val restored = restoreDeletedPostsBySnapshots(listOf(snapshot), useBatchLookup = false).single()
        sideEffectDispatcher.enqueue(restored.sideEffect.command, restored.sideEffect.domainEvent)
        return restored.post
    }

    fun restoreDeletedPostsBySnapshots(
        snapshots: List<AdmDeletedPostSnapshotDto>,
        useBatchLookup: Boolean,
    ): List<RestoredPostResult> {
        if (snapshots.isEmpty()) return emptyList()
        val restoredSlugsById = HashMap<Long, String>(snapshots.size)
        snapshots.forEach { snapshot ->
            val id = snapshot.id
            val restoredSlug = slugAssignmentSupport.resolveSlugForRestore(snapshot)
            if (restoredSlug != null && restoredSlug != snapshot.slug) {
                postRepository.updateDeletedPostSlugById(id, restoredSlug)
                restoredSlugsById[id] = restoredSlug
            }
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
                    ?.also { restoredPost ->
                        restoredSlugsById[snapshot.id]?.let { restoredPost.slug = it }
                    }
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
            val isPublic = restoredPost.published && restoredPost.listed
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
                                PostReadCacheInvalidationScope.forLifecycle(
                                    published = restoredPost.published,
                                    listed = restoredPost.listed,
                                    publicScope = PostReadCacheInvalidationScope.PublicPostRestored,
                                ),
                            evictReason = "restore",
                            recommendationAction = PostRecommendationSideEffect.NONE,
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

    fun hardDeleteDeletedByIdForAdmin(id: Long) {
        val snapshot =
            postRepository.findDeletedSnapshotById(id)
                ?: throw AppException(ErrorCode.NOT_FOUND, "해당 글을 찾을 수 없습니다.")
        val sideEffect = performHardDeleteBySnapshot(snapshot)
        sideEffectDispatcher.enqueue(sideEffect.command, sideEffect.domainEvent)
    }

    fun performHardDeleteBySnapshot(snapshot: AdmDeletedPostSnapshotDto): QueuedPostSideEffect {
        val id = snapshot.id
        val hardDeleted = postRepository.hardDeleteDeletedById(id)
        if (!hardDeleted) {
            throw AppException(ErrorCode.NOT_FOUND, "이미 영구삭제되었거나 존재하지 않는 글입니다.")
        }
        postRepository.deleteImageReferencesByPostId(id)
        postRevisionRepository?.deleteByPostId(id)
        postSlugHistoryRepository?.deleteHistoryByPostId(id)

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
                    PostReadCacheInvalidationScope.forLifecycle(
                        published = snapshot.published,
                        listed = snapshot.listed,
                        publicScope = PostReadCacheInvalidationScope.PublicPostHardDeleted,
                    ),
                evictReason = "hard-delete",
                recommendationAction = PostRecommendationSideEffect.NONE,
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
            slug = snapshot.slug,
        )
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
}
