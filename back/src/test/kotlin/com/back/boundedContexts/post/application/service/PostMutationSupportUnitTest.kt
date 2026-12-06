package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.member.application.port.output.MemberRepositoryPort
import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.member.domain.shared.memberMixin.MemberProfileWorkspaceContent
import com.back.boundedContexts.post.application.port.output.PostRepositoryPort
import com.back.boundedContexts.post.application.port.output.PostWriteRequestIdempotencyRepositoryPort
import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.domain.PostWriteRequestIdempotency
import com.back.boundedContexts.post.dto.PostTempDraftSaveRequest
import com.back.boundedContexts.post.model.PostSummaryMode
import com.back.global.app.AppConfig
import com.back.global.exception.application.AppException
import com.back.global.exception.application.ErrorCode
import com.back.standard.util.Ut
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeAll
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.mockito.Mockito.doThrow
import org.mockito.Mockito.mock
import org.mockito.Mockito.never
import org.mockito.Mockito.verify
import org.mockito.Mockito.verifyNoInteractions
import org.mockito.Mockito.`when`
import org.slf4j.LoggerFactory
import org.springframework.orm.ObjectOptimisticLockingFailureException
import tools.jackson.module.kotlin.jacksonObjectMapper
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import java.util.Optional

@DisplayName("PostMutationSupport 단위 테스트")
class PostMutationSupportUnitTest {
    private val logger = LoggerFactory.getLogger(PostMutationSupportUnitTest::class.java)
    private val fixedClock: Clock = Clock.fixed(Instant.parse("2026-12-01T10:00:00Z"), ZoneOffset.UTC)

    private class Fixture(
        private val clock: Clock,
        private val logger: org.slf4j.Logger,
    ) {
        val postRepository: PostRepositoryPort = mock(PostRepositoryPort::class.java)
        val idempotencyRepository: PostWriteRequestIdempotencyRepositoryPort =
            mock(PostWriteRequestIdempotencyRepositoryPort::class.java)
        val memberRepository: MemberRepositoryPort = mock(MemberRepositoryPort::class.java)
        val hydrationService: PostHydrationService = mock(PostHydrationService::class.java)
        val counterService: PostCounterService = mock(PostCounterService::class.java)
        val tagIndexService: PostTagIndexService = mock(PostTagIndexService::class.java)
        val tempDraftService: PostTempDraftService = mock(PostTempDraftService::class.java)
        val summaryWritePolicy = PostSummaryWritePolicy()
        val slugAssignmentSupport: PostSlugAssignmentSupport = mock(PostSlugAssignmentSupport::class.java)
        val revisionApplicationService: PostRevisionApplicationService = mock(PostRevisionApplicationService::class.java)
        val sideEffectDispatcher: PostWriteSideEffectDispatcher = mock(PostWriteSideEffectDispatcher::class.java)

        fun build(
            hydratePost: (Post) -> Post = { it },
            findHydratedById: (Long) -> Post? = { null },
        ): PostMutationSupport =
            PostMutationSupport(
                postRepository = postRepository,
                postWriteRequestIdempotencyRepository = idempotencyRepository,
                memberRepository = memberRepository,
                postHydrationService = hydrationService,
                postCounterService = counterService,
                postTagIndexService = tagIndexService,
                postTempDraftService = tempDraftService,
                summaryWritePolicy = summaryWritePolicy,
                slugAssignmentSupport = slugAssignmentSupport,
                revisionApplicationService = revisionApplicationService,
                sideEffectDispatcher = sideEffectDispatcher,
                clock = clock,
                transactionManager = null,
                logger = logger,
                hydratePost = hydratePost,
                findHydratedById = findHydratedById,
            )
    }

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
        version: Long = 1L,
        deletedAt: Instant? = null,
    ): Post =
        Post(
            id = id,
            author = author,
            title = "제목",
            content = "본문 내용입니다.",
            published = false,
            listed = false,
        ).apply {
            this.createdAt = Instant.parse("2026-12-01T01:00:00Z")
            this.modifiedAt = Instant.parse("2026-12-01T02:00:00Z")
            this.version = version
            this.deletedAt = deletedAt
        }

    @Test
    @DisplayName("write는 멱등 슬롯에 기록된 게시글을 찾을 수 없으면 POST_CONCURRENT_EDIT 예외를 던진다")
    fun `write throws concurrent edit when idempotent slot post cannot be found`() {
        val fixture = Fixture(fixedClock, logger)
        val author = testMember(1L)
        val existingSlot =
            PostWriteRequestIdempotency(
                actor = author,
                requestKey = "idem-missing",
            ).apply {
                postId = 999L
            }
        `when`(fixture.memberRepository.findByIdForUpdate(1L)).thenReturn(Optional.of(author))
        `when`(fixture.idempotencyRepository.findByActorAndRequestKey(author, "idem-missing"))
            .thenReturn(existingSlot)

        val lookedUpIds = mutableListOf<Long>()
        val support =
            fixture.build(
                findHydratedById = { id ->
                    lookedUpIds += id
                    null
                },
            )

        assertThatThrownBy {
            support.write(
                author = author,
                title = "제목",
                content = "본문",
                published = false,
                listed = false,
                idempotencyKey = "idem-missing",
                contentHtml = null,
                summary = null,
                summaryMode = PostSummaryMode.AUTO,
                scheduledAt = null,
                seriesName = null,
                seriesOrder = null,
                canonicalUrl = null,
                slug = null,
            )
        }.isInstanceOf(AppException::class.java)
            .satisfies({ ex ->
                val appEx = ex as AppException
                assertThat(appEx.errorCode).isEqualTo(ErrorCode.POST_CONCURRENT_EDIT)
                assertThat(appEx.message).contains("이전 작성 요청 결과를 확인할 수 없습니다")
            })

        assertThat(lookedUpIds).containsExactly(999L)
        verifyNoInteractions(fixture.postRepository, fixture.sideEffectDispatcher)
    }

    @Test
    @DisplayName("modifyInternal은 flush 시 낙관적 락 충돌이 발생하면 POST_CONCURRENT_EDIT으로 변환한다")
    fun `modifyInternal translates optimistic locking failure into POST_CONCURRENT_EDIT`() {
        val fixture = Fixture(fixedClock, logger)
        val author = testMember(1L)
        val post = testPost(id = 20L, author = author, version = 3L)
        `when`(fixture.tempDraftService.isTempDraft(post)).thenReturn(false)
        `when`(fixture.tagIndexService.extractNormalizedTags(post.content)).thenReturn(emptyList())
        `when`(
            fixture.slugAssignmentSupport.applySlugOnModify(
                post = post,
                title = "수정 제목",
                explicitBaseSlug = null,
                wasTempDraft = false,
                wasPublished = false,
            ),
        ).thenReturn(false)
        doThrow(ObjectOptimisticLockingFailureException(Post::class.java, 20L))
            .`when`(fixture.postRepository)
            .flush()

        val support = fixture.build()

        assertThatThrownBy {
            support.modifyInternal(
                actor = author,
                post = post,
                title = "수정 제목",
                content = "수정 본문",
                published = false,
                listed = false,
                expectedVersion = 3L,
                contentHtml = null,
                summary = null,
                summaryMode = null,
                scheduledAt = null,
                seriesName = null,
                seriesOrder = null,
                canonicalUrl = null,
                updatePublishingMetadata = false,
                slug = null,
            )
        }.isInstanceOf(AppException::class.java)
            .satisfies({ ex ->
                val appEx = ex as AppException
                assertThat(appEx.errorCode).isEqualTo(ErrorCode.POST_CONCURRENT_EDIT)
                assertThat(appEx.message).contains("다른 세션에서 이미 수정되었습니다")
            })

        verify(fixture.tagIndexService, never()).syncPostTags(post)
        verifyNoInteractions(fixture.revisionApplicationService, fixture.sideEffectDispatcher)
    }

    @Test
    @DisplayName("saveTempDraft는 삭제된 게시글에 대해 NOT_FOUND를 던진다")
    fun `saveTempDraft rejects soft deleted post with NOT_FOUND`() {
        val fixture = Fixture(fixedClock, logger)
        val author = testMember(1L)
        val deletedPost =
            testPost(
                id = 30L,
                author = author,
                version = 1L,
                deletedAt = Instant.parse("2026-12-01T09:00:00Z"),
            )
        `when`(fixture.postRepository.findById(30L)).thenReturn(Optional.of(deletedPost))

        val support = fixture.build()

        assertThatThrownBy {
            support.saveTempDraft(
                actor = author,
                postId = 30L,
                request = PostTempDraftSaveRequest(title = "임시", content = "내용"),
            )
        }.isInstanceOf(AppException::class.java)
            .satisfies({ ex ->
                val appEx = ex as AppException
                assertThat(appEx.errorCode).isEqualTo(ErrorCode.NOT_FOUND)
                assertThat(appEx.message).contains("존재하지 않는 글입니다.")
            })

        verifyNoInteractions(fixture.hydrationService, fixture.tempDraftService, fixture.sideEffectDispatcher)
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
