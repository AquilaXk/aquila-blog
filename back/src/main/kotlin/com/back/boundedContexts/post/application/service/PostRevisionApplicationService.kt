package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.member.dto.MemberDto
import com.back.boundedContexts.post.application.port.output.PostRepositoryPort
import com.back.boundedContexts.post.application.port.output.PostRevisionRepositoryPort
import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.dto.PostDto
import com.back.boundedContexts.post.dto.PostPreviewExtractor
import com.back.boundedContexts.post.dto.PostRevisionSnapshotDto
import com.back.boundedContexts.post.dto.PostRevisionSummaryDto
import com.back.boundedContexts.post.event.PostModifiedEvent
import com.back.boundedContexts.post.model.PostSummarySource
import com.back.global.exception.application.AppException
import com.back.global.exception.application.ErrorCode
import com.back.global.security.application.ContentHtmlTrustState
import com.back.global.security.application.HtmlContentSanitizer
import com.back.global.storage.application.UploadedFileUrlCodec
import com.back.standard.extensions.getOrThrow
import org.slf4j.Logger
import org.springframework.orm.ObjectOptimisticLockingFailureException
import java.util.UUID
import kotlin.jvm.optionals.getOrNull

/**
 * 참조 구현: TryGhost/Ghost (MIT) & payloadcms/payload (MIT) — 게시글 리비전 이력 조회·기록·복원
 */
internal class PostRevisionApplicationService(
    private val postRepository: PostRepositoryPort,
    private val postHydrationService: PostHydrationService,
    private val postTagIndexService: PostTagIndexService,
    private val postRevisionRepository: PostRevisionRepositoryPort?,
    private val summaryWritePolicy: PostSummaryWritePolicy,
    private val sideEffectDispatcher: PostWriteSideEffectDispatcher,
    private val logger: Logger,
) {
    private class RevisionRestoreBeforeState(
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

    private class RevisionRestoreAfterState(
        val tags: List<String>,
        val attachmentKeys: UploadedFileUrlCodec.PartitionedObjectKeys,
    )

    fun getPostRevisionsForAdmin(postId: Long): List<PostRevisionSummaryDto> {
        if (!postRepository.existsById(postId)) {
            throw AppException(ErrorCode.NOT_FOUND, "해당 글을 찾을 수 없습니다.")
        }
        return postRevisionRepository?.findSummariesByPostId(postId, MAX_REVISIONS_PER_POST) ?: emptyList()
    }

    fun getPostRevisionSnapshotForAdmin(
        postId: Long,
        revisionId: Long,
    ): PostRevisionSnapshotDto {
        if (!postRepository.existsById(postId)) {
            throw AppException(ErrorCode.NOT_FOUND, "해당 글을 찾을 수 없습니다.")
        }
        return postRevisionRepository?.findByPostIdAndRevisionId(postId, revisionId)
            ?: throw AppException(ErrorCode.NOT_FOUND, "해당 글의 리비전을 찾을 수 없습니다.")
    }

    fun restorePostRevisionForAdmin(
        actor: Member,
        postId: Long,
        revisionId: Long,
        expectedVersion: Long?,
    ): Post {
        val post = postRepository.findById(postId).getOrNull().getOrThrow()
        postHydrationService.hydratePostAttrs(post)
        postHydrationService.hydrateMembersPublishedProfileWorkspaces(listOf(post.author))
        val currentVersion = post.version ?: 0L
        if (expectedVersion != null && expectedVersion != currentVersion) {
            throw AppException(ErrorCode.POST_CONCURRENT_EDIT, "다른 세션에서 이미 수정되었습니다. 최신 글을 다시 불러온 뒤 수정해주세요.")
        }
        val targetRevision =
            postRevisionRepository?.findByPostIdAndRevisionId(postId, revisionId)
                ?: throw AppException(ErrorCode.NOT_FOUND, "해당 글의 리비전을 찾을 수 없습니다.")

        val beforeState = captureBeforeState(post)
        val afterState = applyRestoredContent(post, targetRevision, expectedVersion, currentVersion)
        enqueueRestoreSideEffects(actor, post, beforeState, afterState)

        logger.info("post_revision_restore_completed postId={} revisionId={} actorId={}", post.id, revisionId, actor.id)
        return post
    }

    fun recordRevision(post: Post) {
        postRevisionRepository?.appendAndTrimRevisions(
            postId = post.id,
            authorId = post.author.id,
            title = post.title,
            content = post.content,
            summaryText = post.summaryText,
            maxRevisionsPerPost = MAX_REVISIONS_PER_POST,
        )
    }

    private fun captureBeforeState(post: Post): RevisionRestoreBeforeState =
        RevisionRestoreBeforeState(
            title = post.title,
            content = post.content,
            contentHtml = post.contentHtml,
            contentHtmlHash = post.contentHtmlHash,
            contentHtmlSanitizerPolicyVersion = post.contentHtmlSanitizerPolicyVersion,
            contentHtmlTrustState = post.contentHtmlTrustState,
            summaryText = post.summaryText,
            summarySource = post.summarySource,
            wasPublic = post.published && post.listed,
            wasPublished = post.published,
            tags = postTagIndexService.extractNormalizedTags(post.content),
        )

    private fun applyRestoredContent(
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
            summaryWritePolicy.applyRestoredRevisionSummary(
                post = post,
                title = targetRevision.title,
                content = targetRevision.content,
                restoredSummary = targetRevision.summaryText,
            )
            postRepository.flush()
            val afterTags = postTagIndexService.syncPostTags(post)
            val currentAttachmentKeys = UploadedFileUrlCodec.extractPartitionedObjectKeysFromContent(post.content)
            postRepository.syncImageReferences(post.id, currentAttachmentKeys.allKeys())
            recordRevision(post)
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

    private fun enqueueRestoreSideEffects(
        actor: Member,
        post: Post,
        beforeState: RevisionRestoreBeforeState,
        afterState: RevisionRestoreAfterState,
    ) {
        val isPublic = post.published && post.listed
        val contentHtmlChanged =
            beforeState.contentHtml != post.contentHtml ||
                beforeState.contentHtmlHash != post.contentHtmlHash ||
                beforeState.contentHtmlSanitizerPolicyVersion != post.contentHtmlSanitizerPolicyVersion ||
                beforeState.contentHtmlTrustState != post.contentHtmlTrustState
        val cacheInvalidationScope =
            if (beforeState.wasPublic || isPublic) {
                PostReadCacheInvalidationScope.PublicPostModified(
                    PostReadCacheInvalidationScope.buildPublicPostChangeImpacts(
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
        sideEffectDispatcher.enqueue(
            PostWriteSideEffectCommand(
                postId = post.id,
                previousContent = beforeState.content,
                currentContent = post.content,
                deletedContent = null,
                beforeTags = beforeState.tags,
                afterTags = afterState.tags,
                cacheInvalidationScope = cacheInvalidationScope,
                evictReason = "restore-revision",
                recommendationAction = if (isPublic) PostRecommendationSideEffect.REFRESH else PostRecommendationSideEffect.EVICT,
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

    companion object {
        // 임의·조정 가능 값: 게시글당 보관할 최대 리비전 수로 실측 근거 없이 복원 이력과 DB 용량 균형으로 정했다.
        const val MAX_REVISIONS_PER_POST = 20
    }
}
