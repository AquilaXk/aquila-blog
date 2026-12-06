package com.back.global.task.adapter.scheduler

import com.back.global.task.annotation.TaskPayloadSensitivity
import com.back.global.task.application.TaskHandlerEntry
import com.back.global.task.application.TaskHandlerMethod
import com.back.global.task.application.TaskHandlerRegistry
import com.back.global.task.application.TaskRetryPolicy
import com.back.standard.dto.TaskPayload
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.mockito.Mockito.mock
import org.mockito.Mockito.times
import org.mockito.Mockito.verify
import org.mockito.Mockito.`when`
import java.time.Clock
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.util.UUID

@DisplayName("TaskPerTypePermitCoordinator 단위 테스트")
class TaskPerTypePermitCoordinatorTest {
    private class MutableClock(
        private var currentInstant: Instant,
    ) : Clock() {
        override fun getZone(): ZoneId = ZoneOffset.UTC

        override fun withZone(zone: ZoneId): Clock = this

        override fun instant(): Instant = currentInstant

        fun advanceMillis(millis: Long) {
            currentInstant = currentInstant.plusMillis(millis)
        }
    }

    private data class DummyPayload(
        override val uid: UUID = UUID.randomUUID(),
        override val aggregateType: String = "TEST",
        override val aggregateId: Long = 1L,
    ) : TaskPayload

    @Suppress("unused")
    private class DummyHandler {
        fun handle(payload: DummyPayload) {}
    }

    private fun handlerEntry(taskType: String): TaskHandlerEntry {
        val handler = DummyHandler()
        val method = DummyHandler::class.java.getMethod("handle", DummyPayload::class.java)
        return TaskHandlerEntry(
            taskType = taskType,
            payloadClass = DummyPayload::class.java,
            handlerMethod = TaskHandlerMethod(handler, method),
            retryPolicy =
                TaskRetryPolicy(
                    label = "test-default",
                    maxRetries = 3,
                    baseDelaySeconds = 1L,
                    backoffMultiplier = 2.0,
                    maxDelaySeconds = 10L,
                ),
            schemaVersion = TaskHandlerRegistry.CURRENT_TASK_PAYLOAD_SCHEMA_VERSION,
            sensitivity = TaskPayloadSensitivity.INTERNAL,
        )
    }

    private fun policy(
        workerConcurrency: Int = 6,
        perTypeAutoTuneEnabled: Boolean = true,
        perTypeAutoTuneMinConcurrent: Int = 1,
    ): TaskProcessorConcurrencyPolicy =
        TaskProcessorConcurrencyPolicy(
            workerConcurrency = workerConcurrency,
            dynamicConcurrencyEnabled = false,
            dynamicMinConcurrent = 1,
            dynamicBacklogPerSlot = 1,
            dynamicBatchSizeEnabled = false,
            dynamicBatchMinSize = 1,
            dynamicBatchBacklogPerStep = 1,
            dynamicBatchTargetHandlerDurationMs = 1_000,
            dynamicBatchMaxPrefetchMultiplier = 1,
            perTypeAutoTuneEnabled = perTypeAutoTuneEnabled,
            perTypeAutoTuneMinConcurrent = perTypeAutoTuneMinConcurrent,
        )

    @Test
    @DisplayName("perTypeMaxConcurrent에 중복 taskType이 있으면 초기화에서 실패한다")
    fun `duplicate taskType in perTypeMaxConcurrent fails initialization`() {
        val registry = mock(TaskHandlerRegistry::class.java)
        val clock = MutableClock(Instant.parse("2026-12-01T10:00:00Z"))

        assertThatThrownBy {
            TaskPerTypePermitCoordinator(
                concurrencyPolicy = policy(),
                taskHandlerRegistry = registry,
                clock = clock,
                perTypeMaxConcurrentRaw = "post.search-index.sync=2,post.search-index.sync=3",
                perTypeAutoTuneEnabled = true,
                perTypeAutoTuneRefreshMs = 5_000L,
            )
        }.isInstanceOf(IllegalArgumentException::class.java)
            .hasMessageContaining("duplicate taskType")
    }

    @Test
    @DisplayName("refreshDynamicLimitsIfNeeded는 등록된 타입의 동적 한도를 계산·적용하고 refresh window 동안 재계산을 생략한다")
    fun `refreshDynamicLimitsIfNeeded applies non-empty dynamic limits and respects refresh window`() {
        val registry = mock(TaskHandlerRegistry::class.java)
        val clock = MutableClock(Instant.parse("2026-12-01T10:00:00Z"))
        `when`(registry.getRegisteredEntries()).thenReturn(
            listOf(
                handlerEntry("task.alpha"),
                handlerEntry("task.beta"),
            ),
        )
        val coordinator =
            TaskPerTypePermitCoordinator(
                concurrencyPolicy = policy(workerConcurrency = 6, perTypeAutoTuneEnabled = true, perTypeAutoTuneMinConcurrent = 1),
                taskHandlerRegistry = registry,
                clock = clock,
                perTypeMaxConcurrentRaw = "",
                perTypeAutoTuneEnabled = true,
                perTypeAutoTuneRefreshMs = 60_000L,
            )

        // refresh 전에는 minConcurrent(1) 폴백 적용
        assertThat(coordinator.canReserveSlot("task.alpha", 0)).isTrue()
        assertThat(coordinator.canReserveSlot("task.alpha", 1)).isFalse()

        coordinator.refreshDynamicLimitsIfNeeded()

        // 6슬롯을 2개 타입에 분배 -> 각 3슬롯
        assertThat(coordinator.canReserveSlot("task.alpha", 2)).isTrue()
        assertThat(coordinator.canReserveSlot("task.alpha", 3)).isFalse()
        assertThat(coordinator.canReserveSlot("task.beta", 2)).isTrue()
        assertThat(coordinator.canReserveSlot("task.beta", 3)).isFalse()

        // refresh window 내 재호출은 레지스트리를 다시 조회하지 않는다
        clock.advanceMillis(59_999L)
        coordinator.refreshDynamicLimitsIfNeeded()
        verify(registry, times(1)).getRegisteredEntries()
    }

    @Test
    @DisplayName("refreshDynamicLimitsIfNeeded는 기존 동적 한도가 채워진 뒤 desiredByType가 비면 stale 동적 한도를 비우고 refresh window를 기록한다")
    fun `refreshDynamicLimitsIfNeeded clears previously populated dynamic limits when desired map becomes empty`() {
        val registry = mock(TaskHandlerRegistry::class.java)
        val clock = MutableClock(Instant.parse("2026-12-01T10:00:00Z"))
        `when`(registry.getRegisteredEntries()).thenReturn(
            listOf(
                handlerEntry("task.explicit"),
                handlerEntry("task.dynamic"),
            ),
            listOf(
                handlerEntry("task.explicit"),
            ),
        )
        val coordinator =
            TaskPerTypePermitCoordinator(
                concurrencyPolicy = policy(workerConcurrency = 6, perTypeAutoTuneEnabled = true, perTypeAutoTuneMinConcurrent = 1),
                taskHandlerRegistry = registry,
                clock = clock,
                perTypeMaxConcurrentRaw = "task.explicit=2",
                perTypeAutoTuneEnabled = true,
                perTypeAutoTuneRefreshMs = 60_000L,
            )

        // 1차 갱신: explicit=2 제외 잔여 예산 4슬롯을 task.dynamic에 부여한다.
        coordinator.refreshDynamicLimitsIfNeeded()
        assertThat(coordinator.canReserveSlot("task.explicit", 1)).isTrue()
        assertThat(coordinator.canReserveSlot("task.explicit", 2)).isFalse()
        assertThat(coordinator.canReserveSlot("task.dynamic", 3)).isTrue()
        assertThat(coordinator.canReserveSlot("task.dynamic", 4)).isFalse()

        // 2차 갱신: refresh window 경과 후 task.dynamic이 레지스트리에서 사라져 desiredByType가 비면 기존 4슬롯 동적 한도를 비워 minConcurrent(1)로 되돌린다.
        clock.advanceMillis(60_000L)
        coordinator.refreshDynamicLimitsIfNeeded()
        assertThat(coordinator.canReserveSlot("task.dynamic", 0)).isTrue()
        assertThat(coordinator.canReserveSlot("task.dynamic", 1)).isFalse()

        // 새 refresh window가 기록되어 직후 재호출 시 레지스트리를 재조회하지 않는다.
        clock.advanceMillis(30_000L)
        coordinator.refreshDynamicLimitsIfNeeded()
        verify(registry, times(2)).getRegisteredEntries()
    }
}
