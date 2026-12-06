package com.back.global.web.config

import com.back.global.web.application.ClientIpResolver
import jakarta.servlet.FilterChain
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletRequestWrapper
import jakarta.servlet.http.HttpServletResponse
import org.springframework.beans.factory.ObjectProvider
import org.springframework.core.Ordered
import org.springframework.core.annotation.Order
import org.springframework.stereotype.Component
import org.springframework.web.filter.OncePerRequestFilter

/**
 * 신뢰 내부 프록시(Caddy)가 전달한 `X-Forwarded-Proto`·`X-Forwarded-Port`만 복원한다.
 *
 * `server.forward-headers-strategy`를 `framework`/`native`로 바꾸지 않는 이유:
 * - `framework`(`ForwardedHeaderFilter`)는 `remoteAddr` 신뢰 경계를 검사하지 않아 외부 스푸핑을 허용하고
 *   `X-Forwarded-For` 헤더를 숨겨 `SecurityConfig` 내부 전용 경로 가드와 `ClientIpResolver`를 깨뜨린다.
 * - `native`(`RemoteIpValve`)는 `request.remoteAddr`을 덮어쓰고 `X-Forwarded-For`를 제거해
 *   `CF-Connecting-IP` 우선순위와 `ApiRateLimitBackstopFilter`의 신뢰 피어 검사를 훼손한다.
 *
 * 다중 홉 `X-Forwarded-Proto`의 Fail-Closed 판정은 Apache Tomcat `RemoteIpValve`
 * (`isForwardedProtoHeaderValueSecure`, Apache-2.0) 규약을 따르며 모든 토큰이 `https`일 때만
 * secure로 승격한다.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 5)
class TrustedProxyForwardedProtoFilter(
    private val clientIpResolverProvider: ObjectProvider<ClientIpResolver>,
) : OncePerRequestFilter() {
    override fun shouldNotFilterAsyncDispatch(): Boolean = false

    override fun shouldNotFilterErrorDispatch(): Boolean = false

    override fun doFilterInternal(
        request: HttpServletRequest,
        response: HttpServletResponse,
        filterChain: FilterChain,
    ) {
        if (request.getHeader(FORWARDED_PROTO_HEADER) == null) {
            filterChain.doFilter(request, response)
            return
        }

        val clientIpResolver = clientIpResolverProvider.getIfAvailable() ?: ClientIpResolver()
        if (!clientIpResolver.isTrustedProxyRemoteAddr(request.remoteAddr)) {
            filterChain.doFilter(request, response)
            return
        }

        val resolution = resolveForwardedScheme(request)
        if (resolution == null) {
            filterChain.doFilter(request, response)
            return
        }

        val resolvedScheme: String
        val resolvedSecure: Boolean
        val resolvedPort: Int
        when (resolution) {
            ForwardedSchemeResolution.HTTPS -> {
                resolvedScheme = SCHEME_HTTPS
                resolvedSecure = true
                resolvedPort = resolveForwardedPort(request, isSecure = true)
            }
            ForwardedSchemeResolution.HTTP -> {
                resolvedScheme = SCHEME_HTTP
                resolvedSecure = false
                resolvedPort = resolveForwardedPort(request, isSecure = false)
            }
            ForwardedSchemeResolution.MIXED_DOWNGRADE_HTTP -> {
                // 다중 홉 중 http·https가 혼재해 Fail-Closed로 강등된 경우,
                // 외곽 HTTPS 프록시의 X-Forwarded-Port(예: 443)를 http 스킴에 결합하지 않고 80으로 고정한다.
                resolvedScheme = SCHEME_HTTP
                resolvedSecure = false
                resolvedPort = DEFAULT_HTTP_PORT
            }
        }
        filterChain.doFilter(
            ForwardedProtoHttpServletRequestWrapper(
                request = request,
                resolvedScheme = resolvedScheme,
                resolvedSecure = resolvedSecure,
                resolvedPort = resolvedPort,
            ),
            response,
        )
    }

    private fun resolveForwardedScheme(request: HttpServletRequest): ForwardedSchemeResolution? {
        val headers = request.getHeaders(FORWARDED_PROTO_HEADER) ?: return null
        var headerCount = 0
        var tokenCount = 0
        var seenHttps = false
        var seenHttp = false

        while (headers.hasMoreElements()) {
            headerCount += 1
            if (headerCount > MAX_FORWARDED_HEADER_COUNT) return null
            val rawHeader = headers.nextElement() ?: return null
            if (rawHeader.length > MAX_FORWARDED_HEADER_LENGTH) return null

            var start = 0
            val length = rawHeader.length
            while (start <= length) {
                var end = rawHeader.indexOf(',', start)
                if (end < 0) end = length

                var tokenStart = start
                var tokenEnd = end
                while (tokenStart < tokenEnd && isHttpOws(rawHeader[tokenStart])) tokenStart += 1
                while (tokenEnd > tokenStart && isHttpOws(rawHeader[tokenEnd - 1])) tokenEnd -= 1

                if (tokenStart == tokenEnd) return null
                tokenCount += 1
                if (tokenCount > MAX_FORWARDED_PROTO_TOKENS) return null

                val tokenLength = tokenEnd - tokenStart
                val isHttps =
                    tokenLength == SCHEME_HTTPS.length &&
                        rawHeader.regionMatches(tokenStart, SCHEME_HTTPS, 0, SCHEME_HTTPS.length, ignoreCase = true)
                val isHttp =
                    !isHttps &&
                        tokenLength == SCHEME_HTTP.length &&
                        rawHeader.regionMatches(tokenStart, SCHEME_HTTP, 0, SCHEME_HTTP.length, ignoreCase = true)

                if (!isHttps && !isHttp) return null
                if (isHttps) seenHttps = true
                if (isHttp) seenHttp = true

                start = end + 1
            }
        }

        if (tokenCount == 0) return null
        return when {
            seenHttps && !seenHttp -> ForwardedSchemeResolution.HTTPS
            !seenHttps && seenHttp -> ForwardedSchemeResolution.HTTP
            else -> ForwardedSchemeResolution.MIXED_DOWNGRADE_HTTP
        }
    }

    private fun resolveForwardedPort(
        request: HttpServletRequest,
        isSecure: Boolean,
    ): Int {
        val defaultPort = if (isSecure) DEFAULT_HTTPS_PORT else DEFAULT_HTTP_PORT
        val headers = request.getHeaders(FORWARDED_PORT_HEADER) ?: return defaultPort
        var headerCount = 0
        var parsedPort: Int? = null

        while (headers.hasMoreElements()) {
            headerCount += 1
            if (headerCount > MAX_FORWARDED_HEADER_COUNT) return defaultPort
            val rawHeader = headers.nextElement() ?: return defaultPort
            if (rawHeader.length > MAX_FORWARDED_HEADER_LENGTH) return defaultPort

            val candidate = parseStrictPort(rawHeader) ?: return defaultPort
            if (parsedPort != null && parsedPort != candidate) return defaultPort
            parsedPort = candidate
        }

        return parsedPort ?: defaultPort
    }

    private fun parseStrictPort(raw: String): Int? {
        var start = 0
        var end = raw.length
        while (start < end && isHttpOws(raw[start])) start += 1
        while (end > start && isHttpOws(raw[end - 1])) end -= 1
        val length = end - start
        if (length == 0 || length > MAX_TCP_PORT_DIGITS) return null

        var port = 0
        for (i in start until end) {
            val ch = raw[i]
            if (ch < '0' || ch > '9') return null
            port = port * 10 + (ch.code - '0'.code)
        }
        return if (port in MIN_TCP_PORT..MAX_TCP_PORT) port else null
    }

    private fun isHttpOws(ch: Char): Boolean = ch == ' ' || ch == '\t'

    private enum class ForwardedSchemeResolution {
        HTTPS,
        HTTP,
        MIXED_DOWNGRADE_HTTP,
    }

    private class ForwardedProtoHttpServletRequestWrapper(
        request: HttpServletRequest,
        private val resolvedScheme: String,
        private val resolvedSecure: Boolean,
        private val resolvedPort: Int,
    ) : HttpServletRequestWrapper(request) {
        override fun getScheme(): String = resolvedScheme

        override fun isSecure(): Boolean = resolvedSecure

        override fun getServerPort(): Int = resolvedPort

        override fun getRequestURL(): StringBuffer {
            val url = StringBuffer()
            url.append(resolvedScheme).append("://")
            val host = serverName.orEmpty()
            if (host.contains(':') && !host.startsWith('[')) {
                url.append('[').append(host).append(']')
            } else {
                url.append(host)
            }
            val isDefaultPort =
                (resolvedScheme == SCHEME_HTTPS && resolvedPort == DEFAULT_HTTPS_PORT) ||
                    (resolvedScheme == SCHEME_HTTP && resolvedPort == DEFAULT_HTTP_PORT)
            if (!isDefaultPort && resolvedPort > 0) {
                url.append(':').append(resolvedPort)
            }
            url.append(requestURI.orEmpty())
            return url
        }
    }

    companion object {
        private const val FORWARDED_PROTO_HEADER = "X-Forwarded-Proto"
        private const val FORWARDED_PORT_HEADER = "X-Forwarded-Port"
        private const val SCHEME_HTTP = "http"
        private const val SCHEME_HTTPS = "https"

        // 근거·제약 고정 값: HTTP/HTTPS 표준 기본 포트와 TCP 16비트 포트 범위(RFC 9110 / RFC 9293)다.
        private const val DEFAULT_HTTP_PORT = 80
        private const val DEFAULT_HTTPS_PORT = 443
        private const val MIN_TCP_PORT = 1
        private const val MAX_TCP_PORT = 65535
        private const val MAX_TCP_PORT_DIGITS = 5

        // 임의·조정 가능 값: 비정상적으로 길거나 중복된 프록시 헤더 파싱을 Fail-Closed로 차단하는 상한이다.
        // 실측 근거가 없으므로 프록시 체인 구성에 따라 조정할 수 있다.
        private const val MAX_FORWARDED_HEADER_COUNT = 8
        private const val MAX_FORWARDED_HEADER_LENGTH = 128
        private const val MAX_FORWARDED_PROTO_TOKENS = 8
    }
}
