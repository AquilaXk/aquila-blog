package com.back.boundedContexts.cloud.adapter.scheduler

import com.back.boundedContexts.cloud.application.service.CloudExternalPlaybackTokenService
import net.javacrumbs.shedlock.spring.annotation.SchedulerLock
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Component

/**
 * 참조 구현: TryGhost/Ghost (MIT) — Iterative batch backlog cleanup with safety bound
 *
 * 만료된 외부 재생 token 행을 배치 삭제합니다.
 * 짧은 grace 이후 삭제하며, token 검증(`findValid`)은 expiresAt만 보므로 grace는 housekeeping용입니다.
 * 백로그 누적 시 락 점유 시간을 쪼개어 연속 처리하도록 최대 10회 루프를 수행합니다.
 */
@Component
@ConditionalOnProperty(
    prefix = "custom.runtime",
    name = ["worker-enabled"],
    havingValue = "true",
    matchIfMissing = true,
)
class CloudExternalPlaybackTokenCleanupScheduledJob(
    private val cloudExternalPlaybackTokenService: CloudExternalPlaybackTokenService,
    @param:Value("\${custom.storage.cloudExternalPlaybackTokenCleanupBatchSize:100}")
    private val batchSize: Int,
) {
    private val log = LoggerFactory.getLogger(javaClass)

    companion object {
        // 임의·조정 가능 값: 단일 스케줄 실행이 DB 락과 워커 스레드를 오래 점유하지 않도록 둔 배치 반복 상한이다.
        private const val MAX_CLEANUP_ITERATIONS = 10
    }

    @Scheduled(fixedDelayString = "\${custom.storage.cloudExternalPlaybackTokenCleanupFixedDelayMs:3600000}")
    @SchedulerLock(name = "cloudExternalPlaybackTokenCleanup", lockAtLeastFor = "PT1M")
    fun cleanupExpiredTokens() {
        var totalPurged = 0
        var iterations = 0
        while (iterations < MAX_CLEANUP_ITERATIONS) {
            val purgedCount = cloudExternalPlaybackTokenService.purgeExpiredTokens(batchSize)
            totalPurged += purgedCount
            iterations++
            if (purgedCount < batchSize) break
        }
        if (totalPurged > 0) {
            log.info("Purged {} expired cloud external playback tokens across {} iterations", totalPurged, iterations)
        }
    }
}
