package com.back.global.security.config

import com.back.global.cache.application.port.output.RedisKeyValuePort
import com.back.global.exception.application.ErrorCode
import com.back.global.web.ErrorResponseSource
import com.back.global.web.ErrorResponseWriter
import com.back.global.web.application.ClientIpResolver
import com.back.global.web.application.IpAddressNormalizer
import io.micrometer.core.instrument.MeterRegistry
import jakarta.servlet.FilterChain
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.beans.factory.ObjectProvider
import org.springframework.beans.factory.annotation.Value
import org.springframework.core.Ordered
import org.springframework.core.annotation.Order
import org.springframework.core.env.Environment
import org.springframework.stereotype.Component
import org.springframework.web.filter.OncePerRequestFilter
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.time.Duration
import java.time.Instant

@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 20)
class ApiRateLimitBackstopFilter(
    private val redisKeyValuePortProvider: ObjectProvider<RedisKeyValuePort>,
    private val clientIpResolverProvider: ObjectProvider<ClientIpResolver>,
    private val meterRegistryProvider: ObjectProvider<MeterRegistry>,
    private val errorResponseWriter: ErrorResponseWriter,
    private val environment: Environment,
    private val publicApiRequestMatcher: PublicApiRequestMatcher,
    @param:Value("\${custom.security.apiRateLimit.enabled:true}")
    private val enabled: Boolean = true,
    @param:Value("\${custom.security.apiRateLimit.requireRedisInProd:true}")
    private val requireRedisInProd: Boolean = true,
    @param:Value("\${custom.security.apiRateLimit.publicReadLimitPerMinute:120}")
    private val publicReadLimitPerMinute: Int = 120,
    @param:Value("\${custom.security.apiRateLimit.privateReadLimitPerMinute:120}")
    private val privateReadLimitPerMinute: Int = 120,
    @param:Value("\${custom.security.apiRateLimit.streamReadLimitPerMinute:600}")
    private val streamReadLimitPerMinute: Int = 600,
    @param:Value("\${custom.security.apiRateLimit.mutationLimitPerMinute:60}")
    private val mutationLimitPerMinute: Int = 60,
    @param:Value("\${custom.security.apiRateLimit.authLimitPerMinute:20}")
    private val authLimitPerMinute: Int = 20,
    @param:Value("\${custom.security.apiRateLimit.internalPublicReadLimitPerMinute:1200}")
    private val internalPublicReadLimitPerMinute: Int = 1200,
    @param:Value("\${custom.security.apiRateLimit.internalEdgeToken:}")
    private val internalEdgeToken: String = "",
) : OncePerRequestFilter() {
    private val configuredInternalEdgeTokenBytes: ByteArray? =
        internalEdgeToken.trim().takeIf { it.isNotEmpty() }?.toByteArray(StandardCharsets.UTF_8)

    init {
        require(publicReadLimitPerMinute > 0) { "publicReadLimitPerMinute must be > 0" }
        require(privateReadLimitPerMinute > 0) { "privateReadLimitPerMinute must be > 0" }
        require(streamReadLimitPerMinute > 0) { "streamReadLimitPerMinute must be > 0" }
        require(mutationLimitPerMinute > 0) { "mutationLimitPerMinute must be > 0" }
        require(authLimitPerMinute > 0) { "authLimitPerMinute must be > 0" }
        require(internalPublicReadLimitPerMinute > 0) { "internalPublicReadLimitPerMinute must be > 0" }
    }

    override fun shouldNotFilter(request: HttpServletRequest): Boolean {
        request.removeAttribute(RESOLVED_BUCKET_ATTRIBUTE)
        if (!enabled) return true
        val path = requestPath(request)
        if (path == "/actuator" || path.startsWith("/actuator/")) return true
        val bucket = bucketFor(request, path) ?: return true
        request.setAttribute(RESOLVED_BUCKET_ATTRIBUTE, bucket)
        return false
    }

    override fun doFilterInternal(
        request: HttpServletRequest,
        response: HttpServletResponse,
        filterChain: FilterChain,
    ) {
        val bucket = resolveRequestBucket(request)

        val redisKeyValuePort = redisKeyValuePortProvider.getIfAvailable()
        if (redisKeyValuePort == null || !redisKeyValuePort.isAvailable()) {
            if (shouldFailClosedWithoutRedis()) {
                writeUnavailable(request, response)
                record(bucket.name, "redis-unavailable")
                return
            }
            filterChain.doFilter(request, response)
            return
        }

        val rawClientIp = (clientIpResolverProvider.getIfAvailable() ?: ClientIpResolver()).resolve(request)
        val clientIpKey = IpAddressNormalizer.normalizeRateLimitKey(rawClientIp)
        val key = redisKey(bucket.name, clientIpKey)
        val count = redisKeyValuePort.incrementAndExpire(key, WINDOW)
        if (count == null) {
            if (shouldFailClosedWithoutRedis()) {
                writeUnavailable(request, response)
                record(bucket.name, "redis-unavailable")
                return
            }
            filterChain.doFilter(request, response)
            return
        }

        if (count > bucket.limit.toLong()) {
            writeTooManyRequests(request, response)
            record(bucket.name, "rejected")
            meterRegistryProvider.getIfAvailable()?.counter("api_rate_limit_rejected_total", "bucket", bucket.name)?.increment()
            return
        }

        record(bucket.name, "accepted")
        filterChain.doFilter(request, response)
    }

    private fun bucketFor(
        request: HttpServletRequest,
        path: String,
    ): Bucket? {
        val method = request.method.uppercase()
        if (method == "OPTIONS") return null
        if (isAuthPath(path)) {
            return Bucket("auth", authLimitPerMinute)
        }
        if (method in SAFE_METHODS && isCloudStreamReadPath(path)) {
            return Bucket("stream-read", streamReadLimitPerMinute)
        }
        if (method in SAFE_METHODS && publicApiRequestMatcher.isPublicReadSafe(method, path)) {
            return resolvePublicReadBucket(request)
        }
        if (method in SAFE_METHODS && API_PATH_REGEX.matches(path)) {
            return Bucket("private-read", privateReadLimitPerMinute)
        }
        if (method !in SAFE_METHODS && API_PATH_REGEX.matches(path)) {
            return Bucket("mutation", mutationLimitPerMinute)
        }
        return null
    }

    private fun resolvePublicReadBucket(request: HttpServletRequest): Bucket {
        val providedToken = request.getHeader(INTERNAL_EDGE_RATE_LIMIT_TOKEN_HEADER)?.trim().orEmpty()
        if (providedToken.isEmpty()) {
            return Bucket("public-read", publicReadLimitPerMinute)
        }
        val expectedBytes = configuredInternalEdgeTokenBytes
        val clientIpResolver = clientIpResolverProvider.getIfAvailable() ?: ClientIpResolver()
        val isTrustedPeer = clientIpResolver.isTrustedProxyRemoteAddr(request.remoteAddr)
        val providedBytes = providedToken.toByteArray(StandardCharsets.UTF_8)
        val tokenMatches =
            expectedBytes != null &&
                isTrustedPeer &&
                MessageDigest.isEqual(expectedBytes, providedBytes)
        if (!tokenMatches) {
            meterRegistryProvider.getIfAvailable()?.counter("api_rate_limit_internal_token_rejected_total")?.increment()
            return Bucket("public-read", publicReadLimitPerMinute)
        }
        return Bucket("internal-public-read", internalPublicReadLimitPerMinute)
    }

    private fun isAuthPath(path: String): Boolean = AUTH_PATHS.any { it.matches(path) }

    private fun isCloudStreamReadPath(path: String): Boolean = CLOUD_STREAM_READ_PATHS.any { it.matches(path) }

    private fun shouldFailClosedWithoutRedis(): Boolean = environment.matchesProfiles("prod") && requireRedisInProd

    private fun requestPath(request: HttpServletRequest): String = RequestPathNormalizer.normalize(request)

    private fun redisKey(
        bucket: String,
        clientIp: String,
    ): String {
        val minuteBucket = Instant.now().epochSecond / WINDOW.seconds
        return "security:api-rate-limit:$bucket:${sanitizeKeyToken(clientIp)}:$minuteBucket"
    }

    private fun sanitizeKeyToken(raw: String): String = raw.replace(KEY_TOKEN_SANITIZE_REGEX, "_").take(96)

    private fun writeTooManyRequests(
        request: HttpServletRequest,
        response: HttpServletResponse,
    ) {
        errorResponseWriter.write(
            request = request,
            response = response,
            errorCode = ErrorCode.API_RATE_LIMITED,
            source = ErrorResponseSource.FILTER,
            retryAfterSeconds = WINDOW.seconds,
        )
    }

    private fun writeUnavailable(
        request: HttpServletRequest,
        response: HttpServletResponse,
    ) {
        errorResponseWriter.write(
            request = request,
            response = response,
            errorCode = ErrorCode.API_PROTECTION_NOT_READY,
            source = ErrorResponseSource.FILTER,
            retryAfterSeconds = 5,
        )
    }

    private fun record(
        bucket: String,
        result: String,
    ) {
        meterRegistryProvider.getIfAvailable()?.counter("api_rate_limit_result_total", "bucket", bucket, "result", result)?.increment()
    }

    internal fun resolveRequestBucket(request: HttpServletRequest): Bucket {
        val cached = request.getAttribute(RESOLVED_BUCKET_ATTRIBUTE) as? Bucket
        if (cached != null) {
            request.removeAttribute(RESOLVED_BUCKET_ATTRIBUTE)
            return cached
        }
        return bucketFor(request, requestPath(request))
            ?: error("ApiRateLimitBackstopFilter invoked without a rate-limit bucket.")
    }

    internal data class Bucket(
        val name: String,
        val limit: Int,
    )

    companion object {
        internal const val INTERNAL_EDGE_RATE_LIMIT_TOKEN_HEADER = "X-Internal-Edge-Rate-Limit-Token"
        private const val RESOLVED_BUCKET_ATTRIBUTE = "com.back.security.rateLimit.resolvedBucket"

        // 근거·제약 고정 값: 버킷 설정 프로퍼티(`*PerMinute`) 단위와 일치해야 하는 1분 고정 윈도우다.
        // 프로퍼티 단위 정의를 바꾸지 않고 이 값을 변경하지 않는다.
        private val WINDOW = Duration.ofMinutes(1)
        private val SAFE_METHODS = setOf("GET", "HEAD")
        private val API_PATH_REGEX = Regex("^/[^/]+/api/.*")
        private val KEY_TOKEN_SANITIZE_REGEX = Regex("[^A-Za-z0-9:._-]")
        private val AUTH_PATHS =
            listOf(
                Regex("^/member/api/v\\d+/auth/admin-email/(request|verify)/?$"),
            )
        private val CLOUD_STREAM_READ_PATHS =
            listOf(
                Regex("^/system/api/v\\d+/adm/cloud/files/\\d+/content/?$"),
                Regex("^/system/api/v\\d+/adm/cloud/files/\\d+/thumbnail/?$"),
                Regex("^/system/api/v\\d+/public/cloud/files/\\d+/playback/?$"),
                Regex("^/system/api/v\\d+/public/cloud/files/\\d+/share/?$"),
            )
    }
}
