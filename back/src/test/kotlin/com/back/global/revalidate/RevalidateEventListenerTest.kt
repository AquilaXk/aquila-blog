package com.back.global.revalidate

import com.back.boundedContexts.member.application.event.MemberPublicProfileChangedEvent
import com.back.boundedContexts.member.application.service.MemberApplicationService
import com.back.boundedContexts.member.dto.MemberDto
import com.back.boundedContexts.post.application.service.PostApplicationService
import com.back.boundedContexts.post.dto.PostDto
import com.back.boundedContexts.post.event.PostWrittenEvent
import com.back.boundedContexts.post.model.PostSummaryMode
import com.back.global.revalidate.adapter.event.RevalidateEventListener
import com.back.global.revalidate.dto.RevalidateHomePayload
import com.back.global.task.adapter.persistence.TaskRepository
import com.back.global.task.application.TaskPayloadEnvelope
import com.back.global.task.domain.TaskStatus
import com.back.support.BaseSeededIntegrationTest
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import tools.jackson.databind.ObjectMapper
import java.util.UUID

@org.junit.jupiter.api.DisplayName("RevalidateEventListener 테스트")
class RevalidateEventListenerTest : BaseSeededIntegrationTest() {
    @Autowired
    private lateinit var memberApplicationService: MemberApplicationService

    @Autowired
    private lateinit var postApplicationService: PostApplicationService

    @Autowired
    private lateinit var taskRepository: TaskRepository

    @Autowired
    private lateinit var revalidateEventListener: RevalidateEventListener

    @Autowired
    private lateinit var objectMapper: ObjectMapper

    @Test
    fun `게시글 저장 시 홈과 상세와 사이트맵 revalidate task가 큐에 적재된다`() {
        val testId = UUID.randomUUID().toString().take(8)
        val author =
            memberApplicationService.join(
                username = "revalidate-author-$testId",
                password = "Abcd1234!",
                nickname = "리밸리데이트작성자-$testId",
                profileImgUrl = null,
                email = "revalidate-author-$testId@example.com",
            )

        val post =
            postApplicationService.write(
                author = author,
                title = "revalidate-post-$testId",
                content = "content",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
            )

        val previousTaskIds = taskRepository.findAll().map { it.id }.toSet()
        revalidateEventListener.handle(
            PostWrittenEvent(
                uid = UUID.randomUUID(),
                postDto = PostDto(post),
                actorDto = MemberDto(author),
            ),
        )

        var revalidateTasks = emptyList<com.back.global.task.domain.Task>()
        repeat(30) {
            val newTasks = taskRepository.findAll().filter { task -> task.id !in previousTaskIds }
            revalidateTasks =
                newTasks.filter {
                    it.taskType == "global.revalidate.home" &&
                        it.aggregateId == post.id
                }
            if (revalidateTasks.size == 4) return@repeat
            Thread.sleep(100)
        }
        assertThat(revalidateTasks).hasSize(4)
        val paths =
            revalidateTasks.map { task ->
                val envelope = objectMapper.readValue(task.payload, TaskPayloadEnvelope::class.java)
                objectMapper.readValue(envelope.payloadJson, RevalidateHomePayload::class.java).path
            }
        assertThat(paths).containsExactlyInAnyOrder("/", "/posts/${post.id}", "/posts/${post.slug}", "/sitemap.xml")
        assertThat(revalidateTasks.map { it.aggregateId }).containsOnly(post.id)
        assertThat(revalidateTasks.map { it.status }).allMatch { status ->
            status in listOf(TaskStatus.PENDING, TaskStatus.PROCESSING, TaskStatus.COMPLETED)
        }
    }

    @Test
    fun `한글 슬러그 게시글은 UTF-8 퍼센트 인코딩된 slug 경로도 revalidate 큐에 적재한다`() {
        val testId = UUID.randomUUID().toString().take(8)
        val author =
            memberApplicationService.join(
                username = "revalidate-ko-$testId",
                password = "Abcd1234!",
                nickname = "한글리밸작성자-$testId",
                profileImgUrl = null,
                email = "revalidate-ko-$testId@example.com",
            )
        val post =
            postApplicationService.write(
                author = author,
                title = "한글 슬러그 테스트",
                content = "content",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
                slug = "한글-슬러그-$testId",
            )

        val previousTaskIds = taskRepository.findAll().map { it.id }.toSet()
        revalidateEventListener.handle(
            PostWrittenEvent(
                uid = UUID.randomUUID(),
                postDto = PostDto(post),
                actorDto = MemberDto(author),
            ),
        )

        var revalidateTasks = emptyList<com.back.global.task.domain.Task>()
        repeat(30) {
            val newTasks = taskRepository.findAll().filter { task -> task.id !in previousTaskIds }
            revalidateTasks =
                newTasks.filter {
                    it.taskType == "global.revalidate.home" &&
                        it.aggregateId == post.id
                }
            if (revalidateTasks.size == 4) return@repeat
            Thread.sleep(100)
        }
        val paths =
            revalidateTasks.map { task ->
                val envelope = objectMapper.readValue(task.payload, TaskPayloadEnvelope::class.java)
                objectMapper.readValue(envelope.payloadJson, RevalidateHomePayload::class.java).path
            }
        val encodedSlug =
            org.springframework.web.util.UriUtils.encodePathSegment(
                post.slug!!,
                java.nio.charset.StandardCharsets.UTF_8,
            )
        assertThat(paths).containsExactlyInAnyOrder("/", "/posts/${post.id}", "/posts/$encodedSlug", "/sitemap.xml")
    }

    @Test
    fun `공개 프로필 변경 시 홈과 소개 페이지 revalidate task가 큐에 적재된다`() {
        val testId = UUID.randomUUID().toString().take(8)
        val member =
            memberApplicationService.join(
                username = "revalidate-profile-$testId",
                password = "Abcd1234!",
                nickname = "프로필작성자-$testId",
                profileImgUrl = null,
                email = "revalidate-profile-$testId@example.com",
            )

        val previousTaskIds = taskRepository.findAll().map { it.id }.toSet()
        revalidateEventListener.handle(
            MemberPublicProfileChangedEvent(
                memberId = member.id,
                previousNickname = member.nickname,
                currentNickname = "새닉네임-$testId",
                previousProfileImgUrl = "",
                currentProfileImgUrl = "",
            ),
        )

        val revalidateTasks =
            taskRepository
                .findAll()
                .filter { task ->
                    task.id !in previousTaskIds &&
                        task.taskType == "global.revalidate.home" &&
                        task.aggregateType == "Member" &&
                        task.aggregateId == member.id
                }

        assertThat(revalidateTasks).hasSize(2)
        val paths =
            revalidateTasks.map { task ->
                val envelope = objectMapper.readValue(task.payload, TaskPayloadEnvelope::class.java)
                objectMapper.readValue(envelope.payloadJson, RevalidateHomePayload::class.java).path
            }
        assertThat(paths).containsExactlyInAnyOrder("/", "/about")
    }
}
