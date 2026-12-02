package com.back.global.revalidate

import com.back.boundedContexts.post.application.support.PostCacheTags
import io.micrometer.core.instrument.MeterRegistry
import jakarta.annotation.PreDestroy
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.http.MediaType
import org.springframework.stereotype.Service
import tools.jackson.databind.ObjectMapper
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * CdnCachePurgeService는 CDN cache-tag 기반 purge를 수행하는 서비스입니다.
 * 쓰기 이벤트(발행/수정/삭제) 이후 태그 무효화를 비동기로 수행해 TTL 의존도를 낮춥니다.
 */
@Service
class CdnCachePurgeService(
    @Value("\${custom.cdn.purge.enabled:false}")
    private val purgeEnabled: Boolean,
    @Value("\${custom.cdn.purge.url:}")
    private val purgeUrl: String,
    @Value("\${custom.cdn.purge.token:}")
    private val purgeToken: String,
    @Value("\${custom.cdn.purge.connectTimeoutMs:1200}")
    connectTimeoutMs: Long,
    @Value("\${custom.cdn.purge.requestTimeoutMs:2500}")
    private val requestTimeoutMs: Long,
    @Value("\${custom.cdn.purge.coalesceWindowMs:1200}")
    private val coalesceWindowMs: Long,
    @Value("\${custom.cdn.purge.coalesceMaxTags:2048}")
    private val coalesceMaxTags: Int,
    private val objectMapper: ObjectMapper,
    private val meterRegistry: MeterRegistry? = null,
) {
    private val log = LoggerFactory.getLogger(javaClass)
    private val normalizedConnectTimeoutMs = connectTimeoutMs.coerceIn(100, 10_000)
    private val httpClient = sharedHttpClient(normalizedConnectTimeoutMs)
    private val coalesceExecutor =
        Executors.newSingleThreadScheduledExecutor { runnable ->
            Thread(runnable, "cdn-cache-purge-coalescer").apply { isDaemon = true }
        }
    private val coalesceLock = Any()
    private var coalesceState: CoalesceState = CoalesceState.Idle

    fun isEnabled(): Boolean = purgeEnabled && purgeUrl.isNotBlank() && purgeToken.isNotBlank()

    fun purgePostReadCaches(
        postId: Long,
        beforeTags: Collection<String> = emptyList(),
        afterTags: Collection<String> = emptyList(),
    ) {
        purgeByTags(
            tags = PostCacheTags.writeInvalidationTags(postId, beforeTags, afterTags),
            reason = "post-write:$postId",
        )
    }

    fun purgePostReadCachesOrThrow(
        postId: Long,
        beforeTags: Collection<String> = emptyList(),
        afterTags: Collection<String> = emptyList(),
    ) {
        if (!isEnabled()) return
        val normalizedTags = normalizeTags(PostCacheTags.writeInvalidationTags(postId, beforeTags, afterTags))
        if (normalizedTags.isEmpty()) return
        purgeByTagsNow(
            normalizedTags = normalizedTags,
            reason = "post-write:$postId",
            throwOnFailure = true,
        )
    }

    fun purgeByTags(
        tags: Collection<String>,
        reason: String,
    ) {
        if (!isEnabled()) return

        val normalizedTags = normalizeTags(tags)
        if (normalizedTags.isEmpty()) return

        enqueueCoalesced(normalizedTags, reason)
    }

    private fun enqueueCoalesced(
        normalizedTags: List<String>,
        reason: String,
    ) {
        var shouldScheduleFlush = false
        var flushNow: Pair<List<String>, String>? = null
        val maxTags = coalesceMaxTags.coerceAtLeast(64)

        synchronized(coalesceLock) {
            when (val current = coalesceState) {
                CoalesceState.Idle -> {
                    val tags = LinkedHashSet<String>(normalizedTags.size).apply { addAll(normalizedTags) }
                    val reasons =
                        LinkedHashSet<String>().apply {
                            if (reason.isNotBlank()) add(reason.take(MAX_REASON_LENGTH))
                        }
                    if (tags.size >= maxTags) {
                        flushNow = snapshotPending(tags, reasons)
                    } else {
                        coalesceState = CoalesceState.Pending(tags, reasons)
                        shouldScheduleFlush = true
                    }
                }
                is CoalesceState.Pending -> {
                    current.tags.addAll(normalizedTags)
                    if (reason.isNotBlank()) {
                        current.reasons.add(reason.take(MAX_REASON_LENGTH))
                    }
                    if (current.tags.size >= maxTags) {
                        coalesceState = CoalesceState.Idle
                        flushNow = snapshotPending(current.tags, current.reasons)
                    }
                }
            }
        }

        flushNow?.let { (tags, reasonSnapshot) ->
            purgeByTagsNow(tags, reasonSnapshot)
        }

        if (shouldScheduleFlush) {
            scheduleCoalescedFlush()
        }
    }

    private fun scheduleCoalescedFlush() {
        val delayMs = coalesceWindowMs.coerceIn(200, 10_000)
        coalesceExecutor.schedule(
            {
                val pending =
                    synchronized(coalesceLock) {
                        when (val current = coalesceState) {
                            CoalesceState.Idle -> null
                            is CoalesceState.Pending -> {
                                coalesceState = CoalesceState.Idle
                                snapshotPending(current.tags, current.reasons)
                            }
                        }
                    }
                if (pending != null && pending.first.isNotEmpty()) {
                    purgeByTagsNow(pending.first, pending.second)
                }
            },
            delayMs,
            TimeUnit.MILLISECONDS,
        )
    }

    private fun snapshotPending(
        tags: LinkedHashSet<String>,
        reasons: LinkedHashSet<String>,
    ): Pair<List<String>, String> = tags.toList() to buildCoalescedReason(reasons)

    private fun buildCoalescedReason(reasons: LinkedHashSet<String>): String {
        if (reasons.isEmpty()) return "coalesced:unspecified"
        val samples = reasons.take(MAX_REASON_SAMPLES)
        val extraCount = (reasons.size - samples.size).coerceAtLeast(0)
        val prefix = samples.joinToString("|")
        if (extraCount == 0) return "coalesced:$prefix"
        return "coalesced:$prefix+$extraCount"
    }

    private sealed interface CoalesceState {
        data object Idle : CoalesceState

        class Pending(
            val tags: LinkedHashSet<String>,
            val reasons: LinkedHashSet<String>,
        ) : CoalesceState
    }

    private fun purgeByTagsNow(
        normalizedTags: List<String>,
        reason: String,
        throwOnFailure: Boolean = false,
    ) {
        val startedAtNanos = System.nanoTime()
        val reasonBucket = reason.substringBefore(':').take(24).ifBlank { "unknown" }
        val reqBody = objectMapper.writeValueAsString(mapOf("tags" to normalizedTags))
        val request =
            HttpRequest
                .newBuilder()
                .uri(URI.create(purgeUrl))
                .timeout(Duration.ofMillis(requestTimeoutMs.coerceIn(200, 15_000)))
                .header("Content-Type", MediaType.APPLICATION_JSON_VALUE)
                .header("Authorization", "Bearer $purgeToken")
                .POST(HttpRequest.BodyPublishers.ofString(reqBody))
                .build()

        runCatching {
            httpClient.send(request, HttpResponse.BodyHandlers.discarding())
        }.onSuccess { response ->
            val elapsedMs = (System.nanoTime() - startedAtNanos).coerceAtLeast(0L) / 1_000_000
            if (response.statusCode() >= 400) {
                meterRegistry
                    ?.timer("cdn.purge.duration", "status", "non_success", "reason", reasonBucket)
                    ?.record(elapsedMs, TimeUnit.MILLISECONDS)
                meterRegistry?.counter("cdn.purge.result", "status", "non_success", "reason", reasonBucket)?.increment()
                log.warn(
                    "cdn_cache_purge_non_success reason={} status={} tags={}",
                    reason,
                    response.statusCode(),
                    normalizedTags.joinToString(","),
                )
                if (throwOnFailure) {
                    throw IllegalStateException(
                        "CDN cache purge returned non-success status=${response.statusCode()} for reason=$reason",
                    )
                }
            } else {
                meterRegistry
                    ?.timer("cdn.purge.duration", "status", "success", "reason", reasonBucket)
                    ?.record(elapsedMs, TimeUnit.MILLISECONDS)
                meterRegistry?.counter("cdn.purge.result", "status", "success", "reason", reasonBucket)?.increment()
                log.info(
                    "cdn_cache_purge_ok reason={} status={} tags={}",
                    reason,
                    response.statusCode(),
                    normalizedTags.joinToString(","),
                )
            }
        }.onFailure { exception ->
            if (exception is IllegalStateException && throwOnFailure) {
                throw exception
            }
            val elapsedMs = (System.nanoTime() - startedAtNanos).coerceAtLeast(0L) / 1_000_000
            meterRegistry
                ?.timer("cdn.purge.duration", "status", "failed", "reason", reasonBucket)
                ?.record(elapsedMs, TimeUnit.MILLISECONDS)
            meterRegistry?.counter("cdn.purge.result", "status", "failed", "reason", reasonBucket)?.increment()
            log.warn(
                "cdn_cache_purge_failed reason={} tags={}",
                reason,
                normalizedTags.joinToString(","),
                exception,
            )
            if (throwOnFailure) {
                throw IllegalStateException("CDN cache purge failed for reason=$reason", exception)
            }
        }
    }

    private fun normalizeTags(tags: Collection<String>): List<String> =
        tags
            .asSequence()
            .map(::normalizeCacheTagToken)
            .filter { it.isNotBlank() }
            .distinct()
            .toList()

    internal fun normalizeCacheTagToken(raw: String): String {
        var start = 0
        var end = raw.length
        while (start < end && raw[start] <= ' ') start++
        while (end > start && raw[end - 1] <= ' ') end--
        if (start >= end) return ""

        val out = CharArray(minOf(end - start, MAX_TAG_LENGTH))
        var outLen = 0
        var pendingHyphen = false
        for (index in start until end) {
            val ch = raw[index]
            val mapped =
                when (ch) {
                    in 'a'..'z', in '0'..'9', ':', '_' -> ch
                    in 'A'..'Z' -> (ch.code or 0x20).toChar()
                    else -> '-'
                }
            if (mapped == '-') {
                if (outLen > 0) pendingHyphen = true
                continue
            }
            if (pendingHyphen) {
                if (outLen >= MAX_TAG_LENGTH) break
                out[outLen++] = '-'
                pendingHyphen = false
            }
            if (outLen >= MAX_TAG_LENGTH) break
            out[outLen++] = mapped
        }
        return if (outLen == 0) "" else String(out, 0, outLen)
    }

    @PreDestroy
    fun shutdownExecutor() {
        coalesceExecutor.shutdownNow()
    }

    companion object {
        private val SHARED_HTTP_CLIENTS = ConcurrentHashMap<Long, HttpClient>()

        // 임의·조정 가능 값: CDN cache-tag 길이와 purge 로그 reason 표본을 제한하는 운영 균형값이다.
        // 벤치마크 근거가 없으므로 CDN 태그 정책과 로그 가독성에 맞춰 조정할 수 있다.
        private const val MAX_TAG_LENGTH = 64
        private const val MAX_REASON_LENGTH = 48
        private const val MAX_REASON_SAMPLES = 3

        private fun sharedHttpClient(connectTimeoutMs: Long): HttpClient =
            SHARED_HTTP_CLIENTS.computeIfAbsent(connectTimeoutMs) { timeoutMs ->
                HttpClient
                    .newBuilder()
                    .connectTimeout(Duration.ofMillis(timeoutMs))
                    .build()
            }
    }
}
