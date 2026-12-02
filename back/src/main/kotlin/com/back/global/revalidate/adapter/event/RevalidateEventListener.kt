package com.back.global.revalidate.adapter.event

import com.back.boundedContexts.member.application.event.MemberPublicProfileChangedEvent
import com.back.boundedContexts.post.event.PostDeletedEvent
import com.back.boundedContexts.post.event.PostModifiedEvent
import com.back.boundedContexts.post.event.PostWrittenEvent
import com.back.global.revalidate.dto.RevalidateHomePayload
import com.back.global.task.annotation.TaskHandler
import com.back.global.task.application.TaskFacade
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Component
import org.springframework.transaction.annotation.Propagation
import org.springframework.transaction.annotation.Transactional
import org.springframework.transaction.event.TransactionPhase
import org.springframework.transaction.event.TransactionalEventListener
import org.springframework.web.util.UriUtils
import java.nio.charset.StandardCharsets
import java.util.UUID

@Component
class RevalidateEventListener(
    private val taskFacade: TaskFacade,
    private val revalidateService: com.back.global.revalidate.RevalidateService,
) {
    // revalidate 큐 적재 실패가 본 요청 트랜잭션을 깨지 않도록 AFTER_COMMIT에서 처리한다.
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    @TransactionalEventListener(
        phase = TransactionPhase.AFTER_COMMIT,
    )
    fun handle(event: PostWrittenEvent) {
        if (!event.postDto.published) return
        enqueueRevalidatePaths(
            sourceEventUid = event.uid,
            aggregateType = event.aggregateType,
            aggregateId = event.aggregateId,
            pathsToRevalidate = postRevalidatePaths(event.aggregateId, event.postDto.slug),
        )
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    @TransactionalEventListener(
        phase = TransactionPhase.AFTER_COMMIT,
    )
    fun handle(event: PostModifiedEvent) {
        if (!event.wasPublic && !event.postDto.published) return
        enqueueRevalidatePaths(
            sourceEventUid = event.uid,
            aggregateType = event.aggregateType,
            aggregateId = event.aggregateId,
            pathsToRevalidate =
                postRevalidatePaths(
                    aggregateId = event.aggregateId,
                    slug = event.postDto.slug,
                    previousSlug = if (event.wasPublic) event.previousSlug else null,
                ),
        )
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    @TransactionalEventListener(
        phase = TransactionPhase.AFTER_COMMIT,
    )
    fun handle(event: PostDeletedEvent) {
        if (!event.postDto.published) return
        enqueueRevalidatePaths(
            sourceEventUid = event.uid,
            aggregateType = event.aggregateType,
            aggregateId = event.aggregateId,
            pathsToRevalidate = postRevalidatePaths(event.aggregateId, event.postDto.slug),
        )
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    @TransactionalEventListener(
        phase = TransactionPhase.AFTER_COMMIT,
    )
    fun handle(event: MemberPublicProfileChangedEvent) =
        enqueueRevalidatePaths(
            sourceEventUid = UUID.randomUUID(),
            aggregateType = "Member",
            aggregateId = event.memberId,
            pathsToRevalidate =
                linkedSetOf(
                    "/",
                    "/about",
                ),
        )

    @TaskHandler
    fun handle(payload: RevalidateHomePayload) {
        revalidateService.revalidatePathOrThrow(payload.path)
    }

    private fun postRevalidatePaths(
        aggregateId: Long,
        slug: String?,
        previousSlug: String? = null,
    ): Set<String> =
        linkedSetOf<String>().apply {
            add("/")
            add("/posts/$aggregateId")
            listOf(slug, previousSlug).forEach { candidate ->
                val trimmedSlug = candidate?.trim()?.takeIf(String::isNotEmpty)
                if (trimmedSlug != null) {
                    add("/posts/${UriUtils.encodePathSegment(trimmedSlug, StandardCharsets.UTF_8)}")
                }
            }
            add("/sitemap.xml")
        }

    private fun enqueueRevalidatePaths(
        sourceEventUid: UUID,
        aggregateType: String,
        aggregateId: Long,
        pathsToRevalidate: Set<String>,
    ) {
        val failures = mutableListOf<Throwable>()
        pathsToRevalidate.forEach { path ->
            runCatching {
                taskFacade.addToQueue(
                    RevalidateHomePayload(
                        uid = revalidateTaskUid(sourceEventUid, path),
                        aggregateType = aggregateType,
                        aggregateId = aggregateId,
                        path = path,
                    ),
                )
            }.onFailure { exception ->
                log.warn(
                    "Failed to enqueue revalidate task: aggregate={}:{} path={}",
                    aggregateType,
                    aggregateId,
                    path,
                    exception,
                )
                failures += exception
            }
        }
        if (failures.isNotEmpty()) throwEnqueueFailure(failures)
    }

    private fun revalidateTaskUid(
        sourceEventUid: UUID,
        path: String,
    ): UUID =
        UUID.nameUUIDFromBytes(
            "post-revalidate:$sourceEventUid:$path".toByteArray(StandardCharsets.UTF_8),
        )

    private fun throwEnqueueFailure(failures: List<Throwable>) {
        val first = failures.first()
        failures.drop(1).forEach(first::addSuppressed)
        if (first is RuntimeException) throw first
        throw IllegalStateException("Revalidate task enqueue failed", first)
    }

    companion object {
        private val log = LoggerFactory.getLogger(RevalidateEventListener::class.java)
    }
}
