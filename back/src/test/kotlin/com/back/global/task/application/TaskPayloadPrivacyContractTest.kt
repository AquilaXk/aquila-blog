package com.back.global.task.application

import com.back.boundedContexts.member.subContexts.memberActionLog.dto.MemberCreateActionLogPayload
import com.back.boundedContexts.post.application.service.PostAttachmentObjectKeySnapshot
import com.back.boundedContexts.post.application.service.PostRecommendationSideEffect
import com.back.boundedContexts.post.application.service.PostWriteSideEffectPayload
import com.back.boundedContexts.post.dto.PostSearchIndexSyncPayload
import com.back.boundedContexts.post.event.PostWrittenEvent
import com.back.global.app.AppConfig
import com.back.global.task.annotation.TaskPayloadSensitivity
import com.back.standard.dto.TaskPayload
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test
import tools.jackson.module.kotlin.jacksonObjectMapper
import java.lang.reflect.Field
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import java.util.UUID

class TaskPayloadPrivacyContractTest {
    private val now = Instant.parse("2026-08-11T00:00:00Z")
    private val objectMapper = jacksonObjectMapper()
    private val codec = TaskPayloadEnvelopeCodec(objectMapper, Clock.fixed(now, ZoneOffset.UTC))

    @Test
    fun `attachment snapshot은 sync와 delete content 동시 지정을 거부한다`() {
        assertThatThrownBy {
            PostAttachmentObjectKeySnapshot.fromContents(
                previousContent = null,
                currentContent = "current",
                deletedContent = "deleted",
            )
        }.isInstanceOf(IllegalStateException::class.java)
            .hasMessage("Post attachment task cannot sync and delete in one payload")
    }

    @Test
    fun `post write v2 envelope은 full body 대신 attachment object key만 저장한다`() {
        val bodySentinel = "private-full-post-body"
        val attachmentKeys =
            withIsolatedAppConfig {
                PostAttachmentObjectKeySnapshot.fromContents(
                    previousContent = null,
                    currentContent = "$bodySentinel ![image](/post/api/v1/images/posts/private.png)",
                    deletedContent = null,
                )
            }
        val payload =
            PostWriteSideEffectPayload(
                uid = UUID.randomUUID(),
                aggregateType = "Post",
                aggregateId = 41L,
                postId = 41L,
                attachmentKeys = attachmentKeys,
                beforeTags = emptyList(),
                afterTags = emptyList(),
                cacheInvalidationTargets = emptySet(),
                evictReason = "test",
                recommendationAction = PostRecommendationSideEffect.NONE,
                domainEventType = null,
                domainEventJson = null,
            )
        val entry = postWriteEntry()

        val envelope = objectMapper.readValue(codec.encode(payload, entry), TaskPayloadEnvelope::class.java)

        assertThat(envelope.payloadJson)
            .contains("posts/private.png")
            .doesNotContain(bodySentinel)
            .doesNotContain("previousContent")
            .doesNotContain("currentContent")
            .doesNotContain("deletedContent")
    }

    @Test
    fun `search index v2 payload omits retired force clear field and rejects historical field`() {
        val payload =
            PostSearchIndexSyncPayload(
                uid = UUID.randomUUID(),
                aggregateType = "Post",
                aggregateId = 43L,
                postId = 43L,
                enqueuedAtEpochMs = now.toEpochMilli(),
            )
        val entry = searchIndexEntry()
        val freshEnvelope = objectMapper.readValue(codec.encode(payload, entry), TaskPayloadEnvelope::class.java)

        assertThat(freshEnvelope.payloadJson).doesNotContain("forceClear")

        val historicalV2 =
            objectMapper.writeValueAsString(
                TaskPayloadEnvelope(
                    schemaVersion = 2,
                    taskType = entry.taskType,
                    sensitivity = entry.sensitivity,
                    createdAtEpochMs = now.toEpochMilli(),
                    expiresAtEpochMs = null,
                    payloadJson =
                        objectMapper.writeValueAsString(
                            mapOf(
                                "uid" to payload.uid,
                                "aggregateType" to payload.aggregateType,
                                "aggregateId" to payload.aggregateId,
                                "postId" to payload.postId,
                                "forceClear" to true,
                                "enqueuedAtEpochMs" to payload.enqueuedAtEpochMs,
                            ),
                        ),
                ),
            )
        assertThatThrownBy {
            codec.decode(historicalV2, metadata(payload, entry.taskType), entry)
        }.isInstanceOf(TaskPayloadQuarantineException::class.java)
            .extracting { exception -> (exception as TaskPayloadQuarantineException).reason }
            .isEqualTo(TaskQuarantineReason.MALFORMED_PAYLOAD)
    }

    @Test
    fun `post write v2 envelope은 NONE action과 N-1 및 authorUsername 생략 payload 호환을 유지한다`() {
        val entry = postWriteEntry()
        val emptyAttachmentKeys =
            withIsolatedAppConfig {
                PostAttachmentObjectKeySnapshot.fromContents(null, null, null)
            }
        val payload =
            PostWriteSideEffectPayload(
                uid = UUID.randomUUID(),
                aggregateType = "Post",
                aggregateId = 51L,
                postId = 51L,
                attachmentKeys = emptyAttachmentKeys,
                beforeTags = emptyList(),
                afterTags = listOf("kotlin"),
                cacheInvalidationTargets = emptySet(),
                evictReason = "test",
                recommendationAction = PostRecommendationSideEffect.NONE,
                domainEventType = null,
                domainEventJson = null,
            )

        val encoded = codec.encode(payload, entry)
        val encodedEnvelope = objectMapper.readValue(encoded, TaskPayloadEnvelope::class.java)
        assertThat(encodedEnvelope.schemaVersion).isEqualTo(2)
        assertThat(encodedEnvelope.payloadJson).contains("\"recommendationAction\":\"NONE\"")

        val postDtoWithoutAuthorUsernameJson =
            """
            {
              "id": 51,
              "createdAt": "2026-08-11T00:00:00Z",
              "modifiedAt": "2026-08-11T00:00:00Z",
              "authorId": 1,
              "authorName": "작성자",
              "authorProfileImgUrl": "",
              "title": "",
              "summary": "",
              "version": 1,
              "published": true,
              "listed": true,
              "likesCount": 0,
              "hitCount": 0
            }
            """.trimIndent()
        val domainEventJson =
            """
            {
              "@class": "${PostWrittenEvent::class.java.name}",
              "uid": "${UUID.randomUUID()}",
              "aggregateType": "PostDto",
              "aggregateId": 51,
              "postDto": $postDtoWithoutAuthorUsernameJson,
              "actorDto": {
                "id": 1,
                "createdAt": "2026-08-11T00:00:00Z",
                "modifiedAt": "2026-08-11T00:00:00Z",
                "isAdmin": true,
                "name": "작성자"
              },
              "beforeTags": [],
              "afterTags": ["kotlin"]
            }
            """.trimIndent()

        val cases = listOf("REFRESH", "EVICT", "NONE", null)
        cases.forEach { actionName ->
            val payloadMap =
                linkedMapOf<String, Any?>(
                    "uid" to payload.uid,
                    "aggregateType" to payload.aggregateType,
                    "aggregateId" to payload.aggregateId,
                    "postId" to payload.postId,
                    "attachmentKeys" to emptyAttachmentKeys,
                    "beforeTags" to emptyList<String>(),
                    "afterTags" to listOf("kotlin"),
                    "cacheInvalidationTargets" to emptyList<String>(),
                    "evictReason" to "rolling",
                    "domainEventType" to PostWrittenEvent::class.java.name,
                    "domainEventJson" to domainEventJson,
                )
            if (actionName != null) {
                payloadMap["recommendationAction"] = actionName
            }
            val envelopeJson =
                objectMapper.writeValueAsString(
                    TaskPayloadEnvelope(
                        schemaVersion = 2,
                        taskType = entry.taskType,
                        sensitivity = entry.sensitivity,
                        createdAtEpochMs = now.toEpochMilli(),
                        expiresAtEpochMs = null,
                        payloadJson = objectMapper.writeValueAsString(payloadMap),
                    ),
                )

            val decoded = codec.decode(envelopeJson, metadata(payload, entry.taskType), entry) as PostWriteSideEffectPayload
            val expectedAction =
                actionName?.let(PostRecommendationSideEffect::valueOf) ?: PostRecommendationSideEffect.NONE
            assertThat(decoded.recommendationAction).isEqualTo(expectedAction)

            val decodedEvent = objectMapper.readValue(decoded.domainEventJson!!, PostWrittenEvent::class.java)
            assertThat(decodedEvent.postDto.id).isEqualTo(51L)
            assertThat(decodedEvent.postDto.slug).isNull()
        }
    }

    @Test
    fun `Wave 2 MemberCreateActionLogPayload legacy authorUsername without slug decodes cleanly into Wave 3 PostDto`() {
        val entry =
            entry(
                taskType = "member.createActionLog",
                payloadClass = MemberCreateActionLogPayload::class.java,
                sensitivity = TaskPayloadSensitivity.PERSONAL,
            )
        val payloadUid = UUID.randomUUID()
        val eventUid = UUID.randomUUID()
        val legacyWave2PayloadJson =
            """
            {
              "uid": "$payloadUid",
              "aggregateType": "PostDto",
              "aggregateId": 88,
              "event": {
                "@class": "${PostWrittenEvent::class.java.name}",
                "uid": "$eventUid",
                "aggregateType": "PostDto",
                "aggregateId": 88,
                "postDto": {
                  "id": 88,
                  "createdAt": "2026-08-11T00:00:00Z",
                  "modifiedAt": "2026-08-11T00:00:00Z",
                  "authorId": 1,
                  "authorName": "작성자",
                  "authorUsername": "admin",
                  "authorProfileImgUrl": "",
                  "title": "",
                  "summary": "",
                  "version": 1,
                  "published": true,
                  "listed": true,
                  "likesCount": 0,
                  "hitCount": 0
                },
                "actorDto": {
                  "id": 1,
                  "createdAt": "2026-08-11T00:00:00Z",
                  "modifiedAt": "2026-08-11T00:00:00Z",
                  "isAdmin": true,
                  "name": "작성자"
                },
                "beforeTags": [],
                "afterTags": ["kotlin"]
              }
            }
            """.trimIndent()
        val envelopeJson =
            objectMapper.writeValueAsString(
                TaskPayloadEnvelope(
                    schemaVersion = 2,
                    taskType = entry.taskType,
                    sensitivity = entry.sensitivity,
                    createdAtEpochMs = now.toEpochMilli(),
                    expiresAtEpochMs = null,
                    payloadJson = legacyWave2PayloadJson,
                ),
            )

        val decoded =
            codec.decode(
                envelopeJson,
                StoredTaskPayloadMetadata(
                    uid = payloadUid,
                    aggregateType = "PostDto",
                    aggregateId = 88L,
                    taskType = entry.taskType,
                ),
                entry,
            ) as MemberCreateActionLogPayload

        val decodedEvent = decoded.event as PostWrittenEvent
        assertThat(decodedEvent.postDto.id).isEqualTo(88L)
        assertThat(decodedEvent.postDto.authorName).isEqualTo("작성자")
        assertThat(decodedEvent.postDto.slug).isNull()
    }

    private fun postWriteEntry(): TaskHandlerEntry =
        entry(
            taskType = PostWriteSideEffectPayload.TASK_TYPE,
            payloadClass = PostWriteSideEffectPayload::class.java,
            sensitivity = TaskPayloadSensitivity.PERSONAL,
        )

    private fun searchIndexEntry(): TaskHandlerEntry =
        entry(
            taskType = "post.search-index.sync",
            payloadClass = PostSearchIndexSyncPayload::class.java,
            sensitivity = TaskPayloadSensitivity.PUBLIC,
        )

    private fun entry(
        taskType: String,
        payloadClass: Class<out TaskPayload>,
        sensitivity: TaskPayloadSensitivity,
    ): TaskHandlerEntry =
        TaskHandlerEntry.withCurrentDecoder(
            taskType = taskType,
            payloadClass = payloadClass,
            handlerMethod =
                TaskHandlerMethod(
                    bean = StubHandler(),
                    method = StubHandler::class.java.getDeclaredMethod("handle", TaskPayload::class.java),
                ),
            retryPolicy = TaskRetryPolicy("test", 3, 1, 2.0, 10),
            schemaVersion = 2,
            sensitivity = sensitivity,
        )

    private fun metadata(
        payload: TaskPayload,
        taskType: String,
    ): StoredTaskPayloadMetadata =
        StoredTaskPayloadMetadata(
            uid = payload.uid,
            aggregateType = payload.aggregateType,
            aggregateId = payload.aggregateId,
            taskType = taskType,
        )

    private fun <T> withIsolatedAppConfig(block: () -> T): T {
        val snapshot = appConfigUrlSnapshot()
        AppConfig(
            siteBackUrl = "https://api.aquilaxk.test",
            siteFrontUrl = "https://www.aquilaxk.test",
        )

        return try {
            block()
        } finally {
            appConfigUrlFields.zip(snapshot).forEach { (field, value) -> field.set(null, value) }
        }
    }

    private fun appConfigUrlSnapshot(): List<Any?> = appConfigUrlFields.map { field -> field.get(null) }

    private val appConfigUrlFields: List<Field> by lazy {
        listOf("siteBackUrl", "siteFrontUrl").map { name ->
            AppConfig::class.java.getDeclaredField(name).apply { isAccessible = true }
        }
    }

    private class StubHandler {
        fun handle(payload: TaskPayload) = Unit
    }
}
