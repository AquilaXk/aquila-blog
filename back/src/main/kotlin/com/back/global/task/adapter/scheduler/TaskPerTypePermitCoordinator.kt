package com.back.global.task.adapter.scheduler

import com.back.global.task.application.TaskHandlerRegistry
import java.time.Clock
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

// 임의·조정 가능 값: 설정 실수로 과도한 taskType별 스레드 점유가 생기지 않게 막는 상한이다.
// 벤치마크 근거가 없으므로 워크로드 특성에 따라 조정할 수 있다.
private const val MAX_CONFIGURED_PER_TYPE_CONCURRENT = 256

/**
 * 태스크 유형별 동시 실행 슬롯과 동적 auto-tune 상한을 관리한다.
 */
internal class TaskPerTypePermitCoordinator(
    private val concurrencyPolicy: TaskProcessorConcurrencyPolicy,
    private val taskHandlerRegistry: TaskHandlerRegistry,
    private val clock: Clock,
    perTypeMaxConcurrentRaw: String,
    private val perTypeAutoTuneEnabled: Boolean,
    private val perTypeAutoTuneRefreshMs: Long,
) {
    private val explicitPerTypeMaxConcurrent = parsePerTypeMaxConcurrent(perTypeMaxConcurrentRaw)
    private val perTypeInFlight = ConcurrentHashMap<String, AtomicInteger>()
    private val perTypeDynamicLimits = ConcurrentHashMap<String, Int>()

    @Volatile
    private var perTypeDynamicRefreshedAtEpochMs: Long = 0

    // 참조 구현: kagkarlsson/db-scheduler (MIT) — 포화 taskType 선제 계산으로 SQL Head-of-Line Blocking 차단
    fun resolveSaturatedTaskTypes(): List<String> {
        if (perTypeInFlight.isEmpty()) return emptyList()
        val saturated = ArrayList<String>()
        for ((taskType, inFlightCounter) in perTypeInFlight) {
            val current = inFlightCounter.get()
            if (current <= 0) continue
            if (current >= resolvePerTypeLimit(taskType)) {
                saturated += taskType
            }
        }
        return saturated
    }

    fun canReserveSlot(
        taskType: String,
        projectedInFlight: Int,
    ): Boolean {
        val maxAllowed = resolvePerTypeLimit(taskType)
        if (maxAllowed <= 0) return false
        val currentInFlight = perTypeInFlight[taskType]?.get() ?: 0
        return currentInFlight + projectedInFlight < maxAllowed
    }

    fun tryAcquirePermit(taskType: String): Boolean {
        val maxAllowed = resolvePerTypeLimit(taskType)
        if (maxAllowed <= 0) return false

        val inFlight = perTypeInFlight.computeIfAbsent(taskType) { AtomicInteger(0) }
        while (true) {
            val current = inFlight.get()
            if (current >= maxAllowed) return false
            if (inFlight.compareAndSet(current, current + 1)) {
                return true
            }
        }
    }

    fun releasePermit(taskType: String) {
        val inFlight = perTypeInFlight[taskType] ?: return
        while (true) {
            val current = inFlight.get()
            if (current <= 0) return
            if (inFlight.compareAndSet(current, current - 1)) {
                return
            }
        }
    }

    fun refreshDynamicLimitsIfNeeded() {
        if (!perTypeAutoTuneEnabled) return

        val nowEpochMs = clock.millis()
        val refreshWindowMs = perTypeAutoTuneRefreshMs.coerceIn(1_000, 300_000)
        if (nowEpochMs - perTypeDynamicRefreshedAtEpochMs < refreshWindowMs) return

        val registeredTaskTypes =
            taskHandlerRegistry
                .getRegisteredEntries()
                .map { it.taskType }
                .distinct()
        if (registeredTaskTypes.isEmpty()) return

        val desiredByType =
            concurrencyPolicy.dynamicPerTypeLimits(
                registeredTaskTypes = registeredTaskTypes,
                explicitPerTypeMaxConcurrent = explicitPerTypeMaxConcurrent,
            )
        if (desiredByType.isEmpty()) {
            perTypeDynamicLimits.clear()
            perTypeDynamicRefreshedAtEpochMs = nowEpochMs
            return
        }

        perTypeDynamicLimits.clear()
        perTypeDynamicLimits.putAll(desiredByType)
        perTypeDynamicRefreshedAtEpochMs = nowEpochMs
    }

    private fun resolvePerTypeLimit(taskType: String): Int {
        // Auto-tune refresh 지연/예산 소진으로 limit map이 비어도 task type을 영구 0 permit로 막지 않는다.
        // 전체 동시성은 worker semaphore가 제한하므로, 미지정 타입은 최소 1 슬롯으로 처리 기회를 보장한다.
        return concurrencyPolicy.perTypeLimit(taskType, explicitPerTypeMaxConcurrent, perTypeDynamicLimits)
    }

    private fun parsePerTypeMaxConcurrent(raw: String): Map<String, Int> {
        if (raw.isBlank()) return emptyMap()
        val parsed = linkedMapOf<String, Int>()
        raw.split(",").forEach { rawToken ->
            val token = rawToken.trim()
            val parts = token.split("=", limit = 2)
            require(parts.size == 2) {
                "custom.task.processor.perTypeMaxConcurrent entry must use taskType=limit: '$token'"
            }
            val taskType = parts[0].trim()
            val limit = parts[1].trim().toIntOrNull()
            require(taskType.isNotBlank() && limit != null && limit in 1..MAX_CONFIGURED_PER_TYPE_CONCURRENT) {
                "custom.task.processor.perTypeMaxConcurrent entry is invalid: '$token'"
            }
            require(parsed.putIfAbsent(taskType, limit) == null) {
                "custom.task.processor.perTypeMaxConcurrent contains duplicate taskType: '$taskType'"
            }
        }
        return parsed
    }
}
