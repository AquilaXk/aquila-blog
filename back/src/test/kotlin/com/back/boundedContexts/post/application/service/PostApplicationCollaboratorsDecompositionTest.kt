package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.member.domain.shared.memberMixin.MemberProfileWorkspaceContent
import com.back.boundedContexts.post.application.port.output.PostRepositoryPort
import com.back.boundedContexts.post.application.port.output.PostRevisionRepositoryPort
import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.dto.AdmDeletedPostDto
import com.back.boundedContexts.post.dto.AdmDeletedPostSnapshotDto
import com.back.boundedContexts.post.dto.AdmPostBulkActionType
import com.back.boundedContexts.post.dto.PostRevisionSnapshotDto
import com.back.boundedContexts.post.dto.PostRevisionSummaryDto
import com.back.boundedContexts.post.event.PostWrittenEvent
import com.back.boundedContexts.post.model.PostSummaryMode
import com.back.boundedContexts.post.model.PostSummarySource
import com.back.boundedContexts.post.model.isAutoRefreshable
import com.back.global.app.AppConfig
import com.back.global.exception.application.AppException
import com.back.global.exception.application.ErrorCode
import com.back.global.storage.application.UploadedFileRetentionService
import com.back.global.storage.application.UploadedFileUrlCodec
import com.back.global.task.application.TaskFacade
import com.back.standard.dto.TaskPayload
import com.back.standard.util.Ut
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeAll
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.mockito.ArgumentMatchers
import org.mockito.ArgumentMatchers.anyList
import org.mockito.ArgumentMatchers.anyString
import org.mockito.Mockito
import org.mockito.Mockito.doThrow
import org.mockito.Mockito.mock
import org.mockito.Mockito.verify
import org.mockito.Mockito.`when`
import org.mockito.invocation.InvocationOnMock
import org.slf4j.LoggerFactory
import org.springframework.orm.ObjectOptimisticLockingFailureException
import org.springframework.transaction.support.TransactionSynchronizationManager
import tools.jackson.databind.ObjectMapper
import tools.jackson.module.kotlin.jacksonObjectMapper
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import java.util.Optional
import java.util.UUID

@DisplayName("PostApplicationService 분해 협력자 단위 테스트")
class PostApplicationCollaboratorsDecompositionTest {
    private val logger = LoggerFactory.getLogger(PostApplicationCollaboratorsDecompositionTest::class.java)
    private val objectMapper: ObjectMapper = jacksonObjectMapper()
    private val fixedClock: Clock = Clock.fixed(Instant.parse("2026-12-01T10:00:00Z"), ZoneOffset.UTC)

    private fun anyTaskPayload(): TaskPayload =
        ArgumentMatchers.any(TaskPayload::class.java)
            ?: PostWriteSideEffectCommand(
                postId = 0L,
                previousContent = null,
                currentContent = null,
                deletedContent = null,
                beforeTags = emptyList(),
                afterTags = emptyList(),
                cacheInvalidationScope = PostReadCacheInvalidationScope.None,
                evictReason = "dummy",
                recommendationAction = PostRecommendationSideEffect.NONE,
            ).toTaskPayload(null, objectMapper)

    private fun anyPost(): Post =
        ArgumentMatchers.any(Post::class.java)
            ?: Post(id = 0L, author = Member(id = 0L, username = "dummy", nickname = "dummy", apiKey = "dummy"), title = "", content = "")

    private fun anyDeletedPagedQuery(): PostRepositoryPort.DeletedPagedQuery =
        ArgumentMatchers.any(PostRepositoryPort.DeletedPagedQuery::class.java)
            ?: PostRepositoryPort.DeletedPagedQuery("", 0, 1)

    private fun testMember(id: Long = 1L): Member =
        Member(
            id = id,
            username = "author$id",
            nickname = "작성자$id",
            apiKey = "key-$id",
        ).apply {
            createdAt = Instant.parse("2026-12-01T00:00:00Z")
            modifiedAt = Instant.parse("2026-12-01T00:00:00Z")
            setProfileWorkspacePublishedContent(MemberProfileWorkspaceContent())
        }

    private fun testPost(
        id: Long = 10L,
        author: Member = testMember(),
        title: String = "제목",
        content: String = "tags: spring\n\n본문 내용입니다.",
        published: Boolean = true,
        listed: Boolean = true,
        version: Long? = 1L,
        tempDraft: Boolean = false,
        seriesName: String? = "시리즈A",
    ): Post =
        Post(
            id = id,
            author = author,
            title = title,
            content = content,
            published = published,
            listed = listed,
            seriesName = seriesName,
        ).apply {
            this.createdAt = Instant.parse("2026-12-01T01:00:00Z")
            this.modifiedAt = Instant.parse("2026-12-01T02:00:00Z")
            this.version = version
            this.isTempDraft = tempDraft
        }

    @Test
    @DisplayName("PostSummaryWritePolicy는 생성·수정·리비전 복원 요약 정책 전 분기를 검증한다")
    fun summaryWritePolicyCoversAllPaths() {
        val policy = PostSummaryWritePolicy()
        policy.validateCreateIntent(null, PostSummaryMode.AUTO)
        policy.validateCreateIntent("수동 요약", PostSummaryMode.MANUAL)
        assertThatThrownBy { policy.validateCreateIntent("금지", PostSummaryMode.AUTO) }
            .isInstanceOf(AppException::class.java)
        assertThatThrownBy { policy.validateCreateIntent("   ", PostSummaryMode.MANUAL) }
            .isInstanceOf(AppException::class.java)
        assertThatThrownBy { policy.validateCreateIntent(null, PostSummaryMode.MANUAL) }
            .isInstanceOf(AppException::class.java)

        val autoCreated = policy.resolveForCreate("제목", "본문입니다.", null, PostSummaryMode.AUTO)
        assertThat(autoCreated.source.isAutoRefreshable).isTrue()
        val manualCreated = policy.resolveForCreate("제목", "본문입니다.", "직접 요약", PostSummaryMode.MANUAL)
        assertThat(manualCreated.source).isEqualTo(PostSummarySource.MANUAL)

        val autoModified =
            policy.resolveForModify(
                title = "새 제목",
                content = "새 본문",
                previousTitle = "옛 제목",
                previousContent = "옛 본문",
                previousSummaryText = null,
                previousSummarySource = PostSummarySource.NONE,
                submittedSummary = null,
                requestedMode = PostSummaryMode.AUTO,
            )
        assertThat(autoModified!!.source.isAutoRefreshable).isTrue()
        assertThatThrownBy {
            policy.resolveForModify(
                title = "t",
                content = "c",
                previousTitle = "t",
                previousContent = "c",
                previousSummaryText = null,
                previousSummarySource = PostSummarySource.NONE,
                submittedSummary = "unexpected",
                requestedMode = PostSummaryMode.AUTO,
            )
        }.isInstanceOf(AppException::class.java)

        val manualModified =
            policy.resolveForModify(
                title = "t",
                content = "c",
                previousTitle = "t",
                previousContent = "c",
                previousSummaryText = null,
                previousSummarySource = PostSummarySource.NONE,
                submittedSummary = "수동 요약",
                requestedMode = PostSummaryMode.MANUAL,
            )
        assertThat(manualModified?.source).isEqualTo(PostSummarySource.MANUAL)

        assertThatThrownBy {
            policy.resolveForModify(
                title = "t",
                content = "c",
                previousTitle = "t",
                previousContent = "c",
                previousSummaryText = null,
                previousSummarySource = PostSummarySource.NONE,
                submittedSummary = "summary-without-mode",
                requestedMode = null,
            )
        }.isInstanceOf(AppException::class.java)

        val refreshedWhenNullPrev =
            policy.resolveForModify(
                title = "새 제목",
                content = "변경된 본문",
                previousTitle = "옛 제목",
                previousContent = "옛 본문",
                previousSummaryText = null,
                previousSummarySource = PostSummarySource.NONE,
                submittedSummary = null,
                requestedMode = null,
            )
        assertThat(refreshedWhenNullPrev!!.source.isAutoRefreshable).isTrue()

        val prevAuto = PostSummaryResolver.resolveAutomatic("옛 제목", "옛 본문")
        val refreshedWhenMatchedPrevAuto =
            policy.resolveForModify(
                title = "새 제목",
                content = "또 변경된 본문",
                previousTitle = "옛 제목",
                previousContent = "옛 본문",
                previousSummaryText = prevAuto.text,
                previousSummarySource = PostSummarySource.EXTRACTED,
                submittedSummary = null,
                requestedMode = null,
            )
        assertThat(refreshedWhenMatchedPrevAuto!!.source.isAutoRefreshable).isTrue()

        assertThat(
            policy.resolveForModify(
                title = "옛 제목",
                content = "옛 본문",
                previousTitle = "옛 제목",
                previousContent = "옛 본문",
                previousSummaryText = prevAuto.text,
                previousSummarySource = PostSummarySource.EXTRACTED,
                submittedSummary = null,
                requestedMode = null,
            ),
        ).isNull()
        assertThat(
            policy.resolveForModify(
                title = "새 제목",
                content = "변경된 본문",
                previousTitle = "옛 제목",
                previousContent = "옛 본문",
                previousSummaryText = "수동 요약",
                previousSummarySource = PostSummarySource.MANUAL,
                submittedSummary = null,
                requestedMode = null,
            ),
        ).isNull()
        assertThat(
            policy.resolveForModify(
                title = "새 제목",
                content = "변경된 본문",
                previousTitle = "옛 제목",
                previousContent = "옛 본문",
                previousSummaryText = "다른 텍스트",
                previousSummarySource = PostSummarySource.EXTRACTED,
                submittedSummary = null,
                requestedMode = null,
            ),
        ).isNull()

        val post = testPost()
        policy.applyRestoredRevisionSummary(post, "제목", "본문 내용", null)
        assertThat(post.summarySource).isEqualTo(PostSummarySource.NONE)
        policy.applyRestoredRevisionSummary(post, "제목", "본문 내용", "   ")
        assertThat(post.summarySource).isEqualTo(PostSummarySource.NONE)
        val longBody = "충분히 긴 일반 본문 문장이 여기에 이어집니다."
        val restoredAuto = PostSummaryResolver.resolveAutomatic("제목", longBody)
        assertThat(restoredAuto.text).isNotBlank()
        policy.applyRestoredRevisionSummary(post, "제목", longBody, restoredAuto.text)
        assertThat(post.summarySource).isEqualTo(restoredAuto.source)
        policy.applyRestoredRevisionSummary(post, "제목", longBody, "커스텀 복원 요약")
        assertThat(post.summarySource).isEqualTo(PostSummarySource.MANUAL)
    }

    @Test
    @DisplayName("PostWriteSideEffectCommand, Dispatcher, Scope가 모든 타깃·예외·커밋 후 경로를 처리한다")
    fun sideEffectDispatcherAndScopeCoverAllPaths() {
        val syncSnapshot =
            PostAttachmentObjectKeySnapshot.fromContents(
                previousContent = "![a](/api/v1/post-images/old.png)",
                currentContent = "![b](/api/v1/post-images/new.png)",
                deletedContent = null,
            )
        assertThat(syncSnapshot.action).isEqualTo(PostAttachmentTaskAction.SYNC)

        val preExtracted = UploadedFileUrlCodec.PartitionedObjectKeys(setOf("img.png"), setOf("doc.pdf"))
        val preExtractedSnapshot =
            PostAttachmentObjectKeySnapshot.fromContents(
                previousContent = null,
                currentContent = "본문",
                deletedContent = null,
                preExtractedCurrentKeys = preExtracted,
            )
        assertThat(preExtractedSnapshot.currentImageObjectKeys).containsExactly("img.png")

        val deleteSnapshot = PostAttachmentObjectKeySnapshot.fromContents(null, null, "삭제본")
        assertThat(deleteSnapshot.action).isEqualTo(PostAttachmentTaskAction.DELETE)

        val noneSnapshot = PostAttachmentObjectKeySnapshot.fromContents(null, null, null)
        assertThat(noneSnapshot.action).isEqualTo(PostAttachmentTaskAction.NONE)

        assertThatThrownBy {
            PostAttachmentObjectKeySnapshot.fromContents(null, "a", "b")
        }.isInstanceOf(IllegalStateException::class.java)

        val allImpactScope =
            PostReadCacheInvalidationScope.PublicPostModified(
                PostReadCacheInvalidationScope.buildPublicPostChangeImpacts(
                    listingVisibilityChanged = true,
                    titleChanged = true,
                    contentChanged = true,
                    tagChanged = true,
                    summaryChanged = true,
                ),
            )
        assertThat(allImpactScope.targets()).containsAll(PostReadCacheInvalidationTarget.entries)
        assertThat(allImpactScope.evicts(PostReadCacheInvalidationTarget.DETAIL)).isTrue()
        assertThat(allImpactScope.isEmpty()).isFalse()

        val titleOnlyImpact =
            PostReadCacheInvalidationScope.PublicPostModified(
                PostReadCacheInvalidationScope.buildPublicPostChangeImpacts(
                    listingVisibilityChanged = false,
                    titleChanged = false,
                    contentChanged = false,
                    tagChanged = false,
                    summaryChanged = false,
                ),
            )
        assertThat(titleOnlyImpact.targets()).containsExactlyInAnyOrder(
            PostReadCacheInvalidationTarget.ADMIN_POSTS_FIRST_PAGE,
            PostReadCacheInvalidationTarget.HOT_READ_PAGES,
        )
        assertThat(PostReadCacheInvalidationScope.fromTargets(emptySet()))
            .isEqualTo(PostReadCacheInvalidationScope.None)
        assertThat(PostReadCacheInvalidationScope.fromTargets(setOf(PostReadCacheInvalidationTarget.DETAIL)).isEmpty())
            .isFalse()
        assertThat(
            PostReadCacheInvalidationScope.forLifecycle(true, true, PostReadCacheInvalidationScope.PublicPostCreated),
        ).isEqualTo(PostReadCacheInvalidationScope.PublicPostCreated)
        assertThat(
            PostReadCacheInvalidationScope.forLifecycle(true, false, PostReadCacheInvalidationScope.PublicPostCreated),
        ).isEqualTo(PostReadCacheInvalidationScope.AdminPostListAndDetail)
        assertThat(
            PostReadCacheInvalidationScope.forLifecycle(false, false, PostReadCacheInvalidationScope.PublicPostCreated),
        ).isEqualTo(PostReadCacheInvalidationScope.AdminPostListOnly)

        val taskFacade = mock(TaskFacade::class.java)
        var shouldThrowOnInvalidate = false
        var invalidateCount = 0
        val invalidator =
            mock(PostReadCacheInvalidator::class.java) { invocation: InvocationOnMock ->
                if (invocation.method.name.startsWith("invalidate")) {
                    if (shouldThrowOnInvalidate) throw RuntimeException("cache down")
                    invalidateCount += 1
                }
                null
            }
        val dispatcher = PostWriteSideEffectDispatcher(taskFacade, objectMapper, invalidator, logger)
        val noInvalidatorDispatcher = PostWriteSideEffectDispatcher(taskFacade, objectMapper, null, logger)

        val defaultCommand =
            PostWriteSideEffectCommand(
                postId = 7L,
                previousContent = null,
                currentContent = "본문",
                deletedContent = null,
                beforeTags = emptyList(),
                afterTags = listOf("kotlin"),
                cacheInvalidationScope = PostReadCacheInvalidationScope.AdminPostListOnly,
                evictReason = "unit",
                recommendationAction = PostRecommendationSideEffect.REFRESH,
            )
        val member = testMember()
        val post = testPost(id = 7L, author = member)
        val event =
            PostWrittenEvent(
                UUID.randomUUID(),
                com.back.boundedContexts.post.dto
                    .PostDto(post),
                com.back.boundedContexts.member.dto
                    .MemberDto(member),
                emptyList(),
                listOf("kotlin"),
            )
        val payload = defaultCommand.toTaskPayload(event, objectMapper)
        assertThat(payload.domainEventType).isEqualTo(PostWrittenEvent::class.java.name)
        assertThat(defaultCommand.toTaskPayload(null, objectMapper).domainEventJson).isNull()

        // 동기화 비활성 상태: 즉시 실행 및 예외 로깅 보호
        dispatcher.invalidatePublicDetailCountersAfterCommit(7L, "like")
        assertThat(invalidateCount).isEqualTo(1)
        noInvalidatorDispatcher.invalidatePublicDetailCountersAfterCommit(7L, "like")

        shouldThrowOnInvalidate = true
        dispatcher.enqueue(defaultCommand, null)
        noInvalidatorDispatcher.enqueue(defaultCommand.copy(cacheInvalidationScope = PostReadCacheInvalidationScope.None), null)
        dispatcher.enqueue(defaultCommand.copy(cacheInvalidationScope = PostReadCacheInvalidationScope.None), null)

        // 동기화 활성 상태: afterCommit 콜백 등록 및 실행
        TransactionSynchronizationManager.initSynchronization()
        try {
            shouldThrowOnInvalidate = false
            dispatcher.enqueue(defaultCommand, event)
            val syncs = TransactionSynchronizationManager.getSynchronizations()
            assertThat(syncs).hasSize(1)
            syncs.forEach { it.afterCommit() }
            assertThat(invalidateCount).isEqualTo(2)
        } finally {
            TransactionSynchronizationManager.clearSynchronization()
        }
        verify(taskFacade, Mockito.times(4)).addToQueue(anyTaskPayload())
    }

    @Test
    @DisplayName("PostRevisionApplicationService는 조회·복원·낙관적 락·null repo 분기를 모두 처리한다")
    fun revisionServiceCoversAllPaths() {
        val postRepository = mock(PostRepositoryPort::class.java)
        val hydrationService = mock(PostHydrationService::class.java)
        val tagIndexService = mock(PostTagIndexService::class.java)
        val revisionRepo = mock(PostRevisionRepositoryPort::class.java)
        val taskFacade = mock(TaskFacade::class.java)
        val invalidator = mock(PostReadCacheInvalidator::class.java)
        val dispatcher = PostWriteSideEffectDispatcher(taskFacade, objectMapper, invalidator, logger)
        val policy = PostSummaryWritePolicy()

        val nullRepoService =
            PostRevisionApplicationService(
                postRepository = postRepository,
                postHydrationService = hydrationService,
                postTagIndexService = tagIndexService,
                postRevisionRepository = null,
                summaryWritePolicy = policy,
                sideEffectDispatcher = dispatcher,
                logger = logger,
            )
        val service =
            PostRevisionApplicationService(
                postRepository = postRepository,
                postHydrationService = hydrationService,
                postTagIndexService = tagIndexService,
                postRevisionRepository = revisionRepo,
                summaryWritePolicy = policy,
                sideEffectDispatcher = dispatcher,
                logger = logger,
            )

        `when`(postRepository.existsById(999L)).thenReturn(false)
        assertThatThrownBy { service.getPostRevisionsForAdmin(999L) }
            .isInstanceOf(AppException::class.java)
            .extracting("errorCode")
            .isEqualTo(ErrorCode.NOT_FOUND)
        assertThatThrownBy { service.getPostRevisionSnapshotForAdmin(999L, 1L) }
            .isInstanceOf(AppException::class.java)
            .extracting("errorCode")
            .isEqualTo(ErrorCode.NOT_FOUND)

        `when`(postRepository.existsById(10L)).thenReturn(true)
        assertThat(nullRepoService.getPostRevisionsForAdmin(10L)).isEmpty()
        assertThatThrownBy { nullRepoService.getPostRevisionSnapshotForAdmin(10L, 1L) }
            .isInstanceOf(AppException::class.java)

        val summary = PostRevisionSummaryDto(1L, 10L, "제목", "요약", 10, Instant.now())
        val snapshot = PostRevisionSnapshotDto(1L, 10L, 1L, "새 제목", "tags: kotlin\n\n새 본문", "복원 요약", Instant.now())
        `when`(revisionRepo.findSummariesByPostId(10L, PostRevisionApplicationService.MAX_REVISIONS_PER_POST))
            .thenReturn(listOf(summary))
        `when`(revisionRepo.findByPostIdAndRevisionId(10L, 1L)).thenReturn(snapshot)
        assertThat(service.getPostRevisionsForAdmin(10L)).containsExactly(summary)
        assertThat(service.getPostRevisionSnapshotForAdmin(10L, 1L)).isEqualTo(snapshot)

        val author = testMember()
        val publicPost = testPost(id = 10L, author = author, published = true, listed = true, version = null)
        `when`(postRepository.findById(10L)).thenReturn(Optional.of(publicPost))
        assertThatThrownBy { service.restorePostRevisionForAdmin(author, 10L, 1L, expectedVersion = 3L) }
            .isInstanceOf(AppException::class.java)
            .extracting("errorCode")
            .isEqualTo(ErrorCode.POST_CONCURRENT_EDIT)

        assertThatThrownBy { nullRepoService.restorePostRevisionForAdmin(author, 10L, 1L, null) }
            .isInstanceOf(AppException::class.java)
            .extracting("errorCode")
            .isEqualTo(ErrorCode.NOT_FOUND)

        `when`(tagIndexService.extractNormalizedTags(anyString())).thenReturn(listOf("spring"))
        `when`(tagIndexService.syncPostTags(anyPost())).thenReturn(listOf("kotlin"))
        val restoredPublic = service.restorePostRevisionForAdmin(author, 10L, 1L, expectedVersion = null)
        assertThat(restoredPublic.title).isEqualTo("새 제목")
        nullRepoService.recordRevision(restoredPublic)

        val unlistedPost = testPost(id = 11L, author = author, published = true, listed = false, version = 2L)
        val draftPost =
            testPost(
                id = 12L,
                author = author,
                title = snapshot.title,
                content = snapshot.content,
                published = false,
                listed = false,
                version = 1L,
            ).apply {
                updateCanonicalSummary(
                    snapshot.summaryText ?: "",
                    PostSummarySource.MANUAL,
                    "h",
                    PostSummaryResolver.ALGORITHM_VERSION,
                    Instant.now(),
                )
            }
        val unlistedSnap = snapshot.copy(postId = 11L)
        val draftSnap = snapshot.copy(postId = 12L)
        `when`(postRepository.findById(11L)).thenReturn(Optional.of(unlistedPost))
        `when`(postRepository.findById(12L)).thenReturn(Optional.of(draftPost))
        `when`(revisionRepo.findByPostIdAndRevisionId(11L, 2L)).thenReturn(unlistedSnap)
        `when`(revisionRepo.findByPostIdAndRevisionId(12L, 3L)).thenReturn(draftSnap)
        service.restorePostRevisionForAdmin(author, 11L, 2L, expectedVersion = 2L)
        service.restorePostRevisionForAdmin(author, 12L, 3L, expectedVersion = 1L)

        doThrow(ObjectOptimisticLockingFailureException(Post::class.java, 12L)).`when`(postRepository).flush()
        assertThatThrownBy { service.restorePostRevisionForAdmin(author, 12L, 3L, expectedVersion = 1L) }
            .isInstanceOf(AppException::class.java)
            .extracting("errorCode")
            .isEqualTo(ErrorCode.POST_CONCURRENT_EDIT)
    }

    @Test
    @DisplayName("PostDeletedLifecycleApplicationService는 soft delete·복원·영구삭제 전 분기를 검증한다")
    fun deletedLifecycleServiceCoversAllPaths() {
        val postRepository = mock(PostRepositoryPort::class.java)
        val retentionService = mock(UploadedFileRetentionService::class.java)
        val hydrationService = mock(PostHydrationService::class.java)
        val counterService = mock(PostCounterService::class.java)
        val tagIndexService = mock(PostTagIndexService::class.java)
        val tempDraftService = mock(PostTempDraftService::class.java)
        val revisionRepo = mock(PostRevisionRepositoryPort::class.java)
        val taskFacade = mock(TaskFacade::class.java)
        val dispatcher = PostWriteSideEffectDispatcher(taskFacade, objectMapper, null, logger)

        val service =
            PostDeletedLifecycleApplicationService(
                postRepository = postRepository,
                uploadedFileRetentionService = retentionService,
                postHydrationService = hydrationService,
                postCounterService = counterService,
                postTagIndexService = tagIndexService,
                postTempDraftService = tempDraftService,
                postRevisionRepository = revisionRepo,
                sideEffectDispatcher = dispatcher,
                clock = fixedClock,
                logger = logger,
            )
        val nullRevService =
            PostDeletedLifecycleApplicationService(
                postRepository = postRepository,
                uploadedFileRetentionService = retentionService,
                postHydrationService = hydrationService,
                postCounterService = counterService,
                postTagIndexService = tagIndexService,
                postTempDraftService = tempDraftService,
                postRevisionRepository = null,
                sideEffectDispatcher = dispatcher,
                clock = fixedClock,
                logger = logger,
            )

        val actor = testMember()
        val tempPost = testPost(id = 20L, author = actor, published = false, listed = false, tempDraft = true)
        `when`(postRepository.findByIdForUpdate(20L)).thenReturn(Optional.of(tempPost))
        `when`(tempDraftService.isTempDraft(tempPost)).thenReturn(true)
        `when`(tagIndexService.extractNormalizedTags(anyString())).thenReturn(listOf("spring"))
        `when`(postRepository.softDeleteById(20L)).thenReturn(false).thenReturn(true)

        assertThatThrownBy { service.deleteById(20L, actor) }.isInstanceOf(AppException::class.java)
        service.deleteById(20L, actor)
        verify(tempDraftService).clearTrackedTempDraftIfMatches(actor, 20L)

        val publicPost = testPost(id = 21L, author = actor, published = true, listed = true, tempDraft = false)
        `when`(tempDraftService.isTempDraft(publicPost)).thenReturn(false)
        `when`(postRepository.softDeleteById(21L)).thenReturn(true)
        val publicDeleteEffect = service.performSoftDelete(publicPost, actor)
        assertThat(publicDeleteEffect.command.seriesNames).containsExactly("시리즈A")

        val deletedDto =
            AdmDeletedPostDto(
                id = 21L,
                title = "삭제글",
                authorId = 1L,
                authorName = "작성자",
                authorProfileImgUrl = "",
                published = true,
                listed = true,
                createdAt = Instant.now(),
                modifiedAt = Instant.now(),
                deletedAt = Instant.now(),
            )
        `when`(postRepository.findDeletedPagedByKw(anyDeletedPagedQuery()))
            .thenReturn(PostRepositoryPort.PagedResult(listOf(deletedDto), 1L))
        assertThat(service.findDeletedPagedByKwForAdmin("kw", 1, 20).totalElements).isEqualTo(1L)

        assertThat(service.restoreDeletedPostsBySnapshots(emptyList(), false)).isEmpty()
        `when`(postRepository.findDeletedSnapshotById(99L)).thenReturn(null)
        assertThatThrownBy { service.restoreDeletedByIdForAdmin(99L) }.isInstanceOf(AppException::class.java)
        assertThatThrownBy { service.hardDeleteDeletedByIdForAdmin(99L) }.isInstanceOf(AppException::class.java)

        val pubSnap = AdmDeletedPostSnapshotDto(31L, "공개복구", "본문", 1L, published = true, listed = true)
        val draftSnap = AdmDeletedPostSnapshotDto(32L, "초안복구", "본문", 1L, published = false, listed = false)
        `when`(postRepository.findDeletedSnapshotById(31L)).thenReturn(pubSnap)
        `when`(postRepository.restoreDeletedById(31L)).thenReturn(false).thenReturn(true)
        assertThatThrownBy { service.restoreDeletedByIdForAdmin(31L) }.isInstanceOf(AppException::class.java)

        `when`(postRepository.findById(31L)).thenReturn(Optional.empty()).thenReturn(Optional.of(testPost(31L, actor)))
        assertThatThrownBy { service.restoreDeletedByIdForAdmin(31L) }.isInstanceOf(AppException::class.java)
        assertThat(service.restoreDeletedByIdForAdmin(31L).id).isEqualTo(31L)

        `when`(postRepository.restoreDeletedById(32L)).thenReturn(true)
        `when`(postRepository.findAllByIds(anyList()))
            .thenReturn(listOf(testPost(31L, actor)))
            .thenReturn(listOf(testPost(31L, actor), testPost(32L, actor, published = false, listed = false)))
        assertThatThrownBy { service.restoreDeletedPostsBySnapshots(listOf(pubSnap, draftSnap), true) }
            .isInstanceOf(AppException::class.java)
        val restoredPair = service.restoreDeletedPostsBySnapshots(listOf(pubSnap, draftSnap), true)
        assertThat(restoredPair).hasSize(2)

        `when`(postRepository.hardDeleteDeletedById(31L)).thenReturn(false).thenReturn(true)
        assertThatThrownBy { service.hardDeleteDeletedByIdForAdmin(31L) }.isInstanceOf(AppException::class.java)
        service.hardDeleteDeletedByIdForAdmin(31L)
        verify(revisionRepo).deleteByPostId(31L)

        `when`(postRepository.findDeletedSnapshotById(32L)).thenReturn(draftSnap)
        `when`(postRepository.hardDeleteDeletedById(32L)).thenReturn(true)
        nullRevService.hardDeleteDeletedByIdForAdmin(32L)
    }

    @Test
    @DisplayName("PostAdminBulkApplicationService는 6종 벌크 액션, 이미 일치하는 상태, 임시초안 발행, 배치 캐시 무효화를 검증한다")
    fun adminBulkServiceCoversAllActions() {
        val postRepository = mock(PostRepositoryPort::class.java)
        val taskFacade = mock(TaskFacade::class.java)
        val hydrationService = mock(PostHydrationService::class.java)
        val tagIndexService = mock(PostTagIndexService::class.java)
        val tempDraftService = mock(PostTempDraftService::class.java)
        val deletedLifecycleService = mock(PostDeletedLifecycleApplicationService::class.java)
        var bulkInvalidateCount = 0
        val invalidator =
            mock(PostReadCacheInvalidator::class.java) { invocation: InvocationOnMock ->
                if (invocation.method.name.startsWith("invalidate")) {
                    bulkInvalidateCount += 1
                }
                null
            }
        val dispatcher = PostWriteSideEffectDispatcher(taskFacade, objectMapper, invalidator, logger)

        val publishedTempDrafts = mutableListOf<Long>()
        val service =
            PostAdminBulkApplicationService(
                postRepository = postRepository,
                taskFacade = taskFacade,
                objectMapper = objectMapper,
                postHydrationService = hydrationService,
                postTagIndexService = tagIndexService,
                postTempDraftService = tempDraftService,
                deletedLifecycleService = deletedLifecycleService,
                sideEffectDispatcher = dispatcher,
                postReadCacheInvalidator = invalidator,
                clock = fixedClock,
                publishTempDraft = { _, p, _, _ -> publishedTempDrafts.add(p.id) },
            )
        val noInvalidatorService =
            PostAdminBulkApplicationService(
                postRepository = postRepository,
                taskFacade = taskFacade,
                objectMapper = objectMapper,
                postHydrationService = hydrationService,
                postTagIndexService = tagIndexService,
                postTempDraftService = tempDraftService,
                deletedLifecycleService = deletedLifecycleService,
                sideEffectDispatcher = dispatcher,
                postReadCacheInvalidator = null,
                clock = fixedClock,
                publishTempDraft = { _, _, _, _ -> },
            )

        val actor = testMember()
        assertThat(service.bulkActionForAdmin(actor, emptyList(), AdmPostBulkActionType.DELETE).processedCount).isZero()

        val activePost = testPost(id = 41L, author = actor, published = true, listed = true)
        val deletedPost = testPost(id = 42L, author = actor).apply { deletedAt = Instant.now() }
        val dummyCmd =
            PostWriteSideEffectCommand(
                postId = 41L,
                previousContent = null,
                currentContent = null,
                deletedContent = null,
                beforeTags = emptyList(),
                afterTags = emptyList(),
                cacheInvalidationScope = PostReadCacheInvalidationScope.AdminPostListAndDetail,
                evictReason = "bulk-delete",
                recommendationAction = PostRecommendationSideEffect.EVICT,
                clearSeriesOnPublicWrite = false,
            )
        `when`(postRepository.findAllByIds(listOf(41L, 42L, 43L))).thenReturn(listOf(activePost, deletedPost))
        `when`(deletedLifecycleService.performSoftDelete(activePost, actor)).thenReturn(QueuedPostSideEffect(dummyCmd, null))
        val deleteRes = service.bulkActionForAdmin(actor, listOf(41L, 41L, 42L, 43L), AdmPostBulkActionType.DELETE)
        assertThat(deleteRes.ids).containsExactly(41L)

        val pubSnap = AdmDeletedPostSnapshotDto(51L, "복구", "본문", 1L, true, true)
        `when`(postRepository.findDeletedSnapshotsByIds(listOf(51L, 52L))).thenReturn(mapOf(51L to pubSnap))
        `when`(deletedLifecycleService.restoreDeletedPostsBySnapshots(listOf(pubSnap), true))
            .thenReturn(
                listOf(
                    PostDeletedLifecycleApplicationService.RestoredPostResult(
                        testPost(51L, actor),
                        QueuedPostSideEffect(
                            dummyCmd.copy(postId = 51L, cacheInvalidationScope = PostReadCacheInvalidationScope.AdminPostListOnly),
                            null,
                        ),
                    ),
                ),
            )
        val restoreRes = noInvalidatorService.bulkActionForAdmin(actor, listOf(51L, 52L), AdmPostBulkActionType.RESTORE)
        assertThat(restoreRes.ids).containsExactly(51L)
        service.bulkActionForAdmin(actor, listOf(51L, 52L), AdmPostBulkActionType.RESTORE)

        `when`(deletedLifecycleService.performHardDeleteBySnapshot(pubSnap))
            .thenReturn(QueuedPostSideEffect(dummyCmd.copy(postId = 51L, clearSeriesOnPublicWrite = true), null))
        assertThat(service.bulkActionForAdmin(actor, listOf(51L, 52L), AdmPostBulkActionType.HARD_DELETE).ids)
            .containsExactly(51L)

        // PUBLISH_LISTED / PUBLISH_UNLISTED / UNPUBLISH_PRIVATE
        val tempDraftPost = testPost(id = 61L, author = actor, published = false, listed = false, tempDraft = true)
        val alreadyListedPost = testPost(id = 62L, author = actor, published = true, listed = true).apply { scheduledAt = null }
        val privatePostWithoutPublishedAt =
            testPost(id = 63L, author = actor, published = false, listed = false).apply { publishedAt = null }
        val privateToUnlistedWithPublishedAt =
            testPost(id = 64L, author = actor, published = false, listed = false).apply {
                publishedAt = Instant.parse("2026-11-01T00:00:00Z")
            }
        val unlistedToPrivate = testPost(id = 65L, author = actor, published = true, listed = false)
        val publicToPrivate = testPost(id = 66L, author = actor, published = true, listed = true)

        `when`(tempDraftService.isTempDraft(tempDraftPost)).thenReturn(true)
        `when`(postRepository.findAllByIds(listOf(61L, 62L, 63L, 42L, 99L)))
            .thenReturn(listOf(tempDraftPost, alreadyListedPost, privatePostWithoutPublishedAt, deletedPost))
        `when`(tagIndexService.extractNormalizedTags(anyString())).thenReturn(listOf("tag"))
        val publishListed =
            service.bulkActionForAdmin(
                actor,
                listOf(61L, 62L, 63L, 42L, 99L),
                AdmPostBulkActionType.PUBLISH_LISTED,
            )
        assertThat(publishListed.ids).containsExactly(61L, 62L, 63L)
        assertThat(publishedTempDrafts).containsExactly(61L)
        assertThat(privatePostWithoutPublishedAt.publishedAt).isEqualTo(fixedClock.instant())

        `when`(postRepository.findAllByIds(listOf(64L))).thenReturn(listOf(privateToUnlistedWithPublishedAt))
        assertThat(service.bulkActionForAdmin(actor, listOf(64L), AdmPostBulkActionType.PUBLISH_UNLISTED).ids)
            .containsExactly(64L)

        val draftToDraftScheduled =
            testPost(id = 67L, author = actor, published = false, listed = false).apply { scheduledAt = Instant.now() }
        `when`(postRepository.findAllByIds(listOf(65L, 66L, 67L)))
            .thenReturn(listOf(unlistedToPrivate, publicToPrivate, draftToDraftScheduled))
        assertThat(service.bulkActionForAdmin(actor, listOf(65L, 66L, 67L), AdmPostBulkActionType.UNPUBLISH_PRIVATE).ids)
            .containsExactly(65L, 66L, 67L)

        assertThat(bulkInvalidateCount).isGreaterThanOrEqualTo(5)
    }

    companion object {
        @JvmStatic
        @BeforeAll
        fun initObjectMapper() {
            Ut.JSON.objectMapper = jacksonObjectMapper()
            AppConfig(
                siteBackUrl = "http://localhost:8080",
                siteFrontUrl = "http://localhost:3000",
            )
        }
    }
}
