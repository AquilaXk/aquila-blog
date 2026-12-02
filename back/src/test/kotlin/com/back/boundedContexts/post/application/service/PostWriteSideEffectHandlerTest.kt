package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.member.dto.MemberDto
import com.back.boundedContexts.post.application.port.output.PostRepositoryPort
import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.dto.PostDto
import com.back.boundedContexts.post.event.PostDeletedEvent
import com.back.global.app.AppConfig
import com.back.global.event.application.EventPublisher
import com.back.global.storage.application.UploadedFileRetentionService
import com.back.global.task.annotation.TaskHandler
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.EnumSource
import org.mockito.Mockito.doThrow
import org.mockito.Mockito.mock
import org.mockito.Mockito.verify
import org.mockito.Mockito.verifyNoInteractions
import org.mockito.Mockito.verifyNoMoreInteractions
import org.springframework.cache.concurrent.ConcurrentMapCacheManager
import org.springframework.context.ApplicationEventPublisher
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.TransactionDefinition
import org.springframework.transaction.TransactionException
import org.springframework.transaction.TransactionStatus
import org.springframework.transaction.support.SimpleTransactionStatus
import tools.jackson.databind.ObjectMapper
import java.time.Instant
import java.util.UUID

@DisplayName("PostWriteSideEffectHandler 테스트")
class PostWriteSideEffectHandlerTest {
    init {
        AppConfig("https://api.aquilaxk.test", "https://www.aquilaxk.test")
    }

    private val uploadedFileRetentionService: UploadedFileRetentionService =
        mock(UploadedFileRetentionService::class.java)
    private val postRepository: PostRepositoryPort = mock(PostRepositoryPort::class.java)
    private val eventPublisher: EventPublisher = mock(EventPublisher::class.java)
    private val handler = newHandler()

    private fun newHandler(eventPublisher: EventPublisher = this.eventPublisher): PostWriteSideEffectHandler =
        PostWriteSideEffectHandler(
            postReadCacheInvalidator = PostReadCacheInvalidator(ConcurrentMapCacheManager()),
            uploadedFileRetentionService = uploadedFileRetentionService,
            postRepository = postRepository,
            eventPublisher = eventPublisher,
            objectMapper = ObjectMapper(),
            transactionManager = NoopTransactionManager(),
        )

    @Test
    @DisplayName("첨부파일 동기화 실패는 후속 작업 handler 밖으로 전파한다")
    fun propagateAttachmentSyncFailure() {
        // given
        doThrow(RuntimeException("storage down"))
            .`when`(uploadedFileRetentionService)
            .syncPostAttachmentKeys(10L, emptyList(), emptyList(), emptyList(), emptyList())

        // when & then
        assertThatThrownBy {
            handler.handle(
                postWriteSideEffectPayload(
                    postId = 10L,
                    previousContent = "before",
                    currentContent = "after",
                    recommendationAction = PostRecommendationSideEffect.NONE,
                ),
            )
        }.isInstanceOf(RuntimeException::class.java)
            .hasMessageContaining("storage down")
    }

    @Test
    @DisplayName("후속 작업 handler는 durable task payload handler로 등록된다")
    fun handlePostWriteSideEffectPayloadAsTaskHandler() {
        // when
        val handlerMethods =
            PostWriteSideEffectHandler::class.java
                .methods
                .filter { method ->
                    method.name == "handle" &&
                        method.parameterTypes.contentEquals(arrayOf(PostWriteSideEffectPayload::class.java))
                }

        // then
        assertThat(handlerMethods).hasSize(1)
        assertThat(handlerMethods.single().getAnnotation(TaskHandler::class.java)).isNotNull()
    }

    @Test
    @DisplayName("외부 post write 이벤트는 후속 작업 이후에 발행한다")
    fun publishDomainEventAfterSideEffects() {
        // given
        val post = testPost(14L)
        val domainEvent =
            PostDeletedEvent(
                uid = UUID.randomUUID(),
                postDto = testPostDto(post.id).forEventLog(),
                actorDto = testMemberDto(post.author.id),
            )

        // when
        handler.handle(
            postWriteSideEffectPayload(
                postId = 14L,
                recommendationAction = PostRecommendationSideEffect.NONE,
                domainEventType = PostDeletedEvent::class.java.name,
                domainEventJson = ObjectMapper().writeValueAsString(domainEvent),
            ),
        )

        // then
        verifyNoInteractions(postRepository)
        verify(eventPublisher).publish(domainEvent)
    }

    @ParameterizedTest
    @EnumSource(PostRecommendationSideEffect::class)
    @DisplayName("모든 recommendationAction 값은 feature store나 게시글 재조회 없이 explicit no-op로 처리한다")
    fun treatAllRecommendationActionsAsNoOpWithoutTouchingPostRepository(action: PostRecommendationSideEffect) {
        // when
        handler.handle(
            postWriteSideEffectPayload(
                postId = 18L,
                recommendationAction = action,
            ),
        )

        // then
        verifyNoInteractions(postRepository, eventPublisher)
    }

    @Test
    @DisplayName("외부 post write 이벤트 발행 실패는 후속 작업 handler 밖으로 전파한다")
    fun propagateDomainEventPublishFailure() {
        // given
        val post = testPost(15L)
        val domainEvent =
            PostDeletedEvent(
                uid = UUID.randomUUID(),
                postDto = testPostDto(post.id).forEventLog(),
                actorDto = testMemberDto(post.author.id),
            )
        doThrow(RuntimeException("event bus down"))
            .`when`(eventPublisher)
            .publish(domainEvent)

        // when & then
        assertThatThrownBy {
            handler.handle(
                postWriteSideEffectPayload(
                    postId = 15L,
                    recommendationAction = PostRecommendationSideEffect.NONE,
                    domainEventType = PostDeletedEvent::class.java.name,
                    domainEventJson = ObjectMapper().writeValueAsString(domainEvent),
                ),
            )
        }.isInstanceOf(RuntimeException::class.java)
            .hasMessageContaining("event bus down")
    }

    @Test
    @DisplayName("삭제 domain event payload는 durable task 처리 중 복원해 발행한다")
    fun publishDeletedDomainEventFromTaskPayload() {
        // given
        val post = testPost(30L)
        val domainEvent =
            PostDeletedEvent(
                uid = UUID.randomUUID(),
                postDto = testPostDto(post.id),
                actorDto = testMemberDto(post.author.id),
                beforeTags = listOf("spring"),
                afterTags = emptyList(),
            )
        val payload =
            postWriteSideEffectPayload(
                postId = 30L,
                recommendationAction = PostRecommendationSideEffect.EVICT,
                domainEventType = PostDeletedEvent::class.java.name,
                domainEventJson = ObjectMapper().writeValueAsString(domainEvent),
            )

        // when
        val applicationEventPublisher = RecordingApplicationEventPublisher()
        newHandler(EventPublisher(applicationEventPublisher)).handle(payload)

        // then
        assertThat(applicationEventPublisher.publishedEvent).isInstanceOf(PostDeletedEvent::class.java)
    }

    @Test
    @DisplayName("domain event 없는 durable task payload도 삭제 첨부 정리를 수행한다")
    fun handleTaskPayloadWithoutDomainEvent() {
        // given
        val payload =
            postWriteSideEffectPayload(
                postId = 34L,
                deletedContent =
                    "![image](/post/api/v1/images/posts/image.png) " +
                        "[file](/post/api/v1/files/posts/file.pdf)",
                recommendationAction = PostRecommendationSideEffect.NONE,
            )

        // when
        handler.handle(payload)

        // then
        verify(uploadedFileRetentionService).scheduleDeletedPostAttachmentKeys(
            listOf("posts/image.png"),
            listOf("posts/file.pdf"),
        )
        verify(postRepository).deleteImageReferencesByPostId(34L)
        verifyNoMoreInteractions(postRepository)
        verifyNoInteractions(eventPublisher)
    }

    @Test
    @DisplayName("알 수 없는 domain event type은 task retry를 위해 실패한다")
    fun failUnknownDomainEventTypeWhenHandlingTaskPayload() {
        // given
        val payload =
            postWriteSideEffectPayload(
                postId = 31L,
                recommendationAction = PostRecommendationSideEffect.EVICT,
                domainEventType = "unknown.event.Type",
                domainEventJson = "{}",
            )

        // when & then
        assertThatThrownBy {
            handler.handle(payload)
        }.isInstanceOf(IllegalStateException::class.java)
            .hasMessageContaining("Unsupported post write domain event type")
        verifyNoInteractions(eventPublisher)
    }

    @Test
    @DisplayName("task payload 처리 중 non-runtime 실패는 retry 가능한 예외로 감싸 전파한다")
    fun wrapNonRuntimeFailureWhenHandlingTaskPayload() {
        // given
        val post = testPost(32L)
        val domainEvent =
            PostDeletedEvent(
                uid = UUID.randomUUID(),
                postDto = testPostDto(post.id),
                actorDto = testMemberDto(post.author.id),
            )
        val applicationEventPublisher = ThrowingApplicationEventPublisher(AssertionError("event publish failed"))

        val payload =
            postWriteSideEffectPayload(
                postId = 32L,
                recommendationAction = PostRecommendationSideEffect.EVICT,
                domainEventType = PostDeletedEvent::class.java.name,
                domainEventJson = ObjectMapper().writeValueAsString(domainEvent),
            )

        // when & then
        assertThatThrownBy {
            newHandler(EventPublisher(applicationEventPublisher)).handle(payload)
        }.isInstanceOf(IllegalStateException::class.java)
            .hasMessageContaining("Post write side effect failed")
            .hasCauseInstanceOf(AssertionError::class.java)
    }

    private fun testPost(id: Long): Post =
        Post(
            id = id,
            author = Member(id = 1, username = "author", nickname = "작성자", apiKey = "author-api-key"),
            title = "title",
            content = "content",
            published = true,
            listed = true,
        )

    private fun testPostDto(id: Long): PostDto =
        PostDto(
            id = id,
            createdAt = Instant.EPOCH,
            modifiedAt = Instant.EPOCH,
            authorId = 1L,
            authorName = "작성자",
            authorUsername = "author",
            authorProfileImgUrl = "",
            title = "title",
            thumbnail = null,
            summary = "summary",
            version = 1L,
            published = true,
            listed = true,
            likesCount = 0,
            hitCount = 0,
        )

    private fun testMemberDto(id: Long): MemberDto =
        MemberDto(
            id = id,
            createdAt = Instant.EPOCH,
            modifiedAt = Instant.EPOCH,
            isAdmin = false,
            name = "작성자",
        )

    private fun postWriteSideEffectPayload(
        postId: Long,
        previousContent: String? = null,
        currentContent: String? = null,
        deletedContent: String? = null,
        beforeTags: List<String> = emptyList(),
        afterTags: List<String> = emptyList(),
        recommendationAction: PostRecommendationSideEffect = PostRecommendationSideEffect.NONE,
        domainEventType: String? = null,
        domainEventJson: String? = null,
    ): PostWriteSideEffectPayload =
        PostWriteSideEffectPayload(
            uid = UUID.randomUUID(),
            aggregateType = "Post",
            aggregateId = postId,
            postId = postId,
            attachmentKeys = PostAttachmentObjectKeySnapshot.fromContents(previousContent, currentContent, deletedContent),
            beforeTags = beforeTags,
            afterTags = afterTags,
            cacheInvalidationTargets = emptySet(),
            evictReason = "test",
            recommendationAction = recommendationAction,
            domainEventType = domainEventType,
            domainEventJson = domainEventJson,
        )

    private class NoopTransactionManager : PlatformTransactionManager {
        override fun getTransaction(definition: TransactionDefinition?): TransactionStatus = SimpleTransactionStatus()

        @Throws(TransactionException::class)
        override fun commit(status: TransactionStatus) = Unit

        @Throws(TransactionException::class)
        override fun rollback(status: TransactionStatus) = Unit
    }

    private class RecordingApplicationEventPublisher : ApplicationEventPublisher {
        var publishedEvent: Any? = null

        override fun publishEvent(event: Any) {
            publishedEvent = event
        }
    }

    private class ThrowingApplicationEventPublisher(
        private val throwable: Throwable,
    ) : ApplicationEventPublisher {
        override fun publishEvent(event: Any): Unit = throw throwable
    }
}
