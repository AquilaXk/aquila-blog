package com.back.global.security.config

import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.beans.factory.annotation.Value
import org.springframework.core.env.Environment
import org.springframework.http.HttpHeaders
import org.springframework.stereotype.Component
import org.springframework.web.cors.CorsConfiguration
import org.springframework.web.cors.CorsUtils
import java.net.URI

/**
 * ApiCorsPolicy는 API 응답 CORS 정책을 단일 지점에서 관리합니다.
 * 보안 예외(401/403) 응답에서도 허용 오리진이면 동일한 CORS 헤더를 강제해
 * 브라우저가 상태 코드를 정상적으로 해석할 수 있도록 보장합니다.
 */
@Component
class ApiCorsPolicy(
    private val environment: Environment,
    @Value("\${custom.site.frontUrl:}")
    private val siteFrontUrl: String,
    @Value("\${custom.site.backUrl:}")
    private val siteBackUrl: String,
) {
    private val configuration =
        CorsConfiguration().apply {
            allowedOriginPatterns = buildAllowedOriginPatterns()
            allowedMethods = listOf("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS")
            allowedHeaders = buildAllowedRequestHeaders()
            allowCredentials = true
            maxAge = 1800
        }

    fun corsConfiguration(): CorsConfiguration = CorsConfiguration(configuration)

    fun isAllowedOrigin(origin: String?): Boolean {
        val normalizedOrigin = origin?.trim().orEmpty()
        if (normalizedOrigin.isBlank()) return false
        return configuration.checkOrigin(normalizedOrigin) != null
    }

    /**
     * 허용된 교차 출처 Origin 요청인 경우 응답 헤더에 CORS 필드를 보강한다.
     * same-origin 요청에는 불필요한 `Access-Control-Allow-Origin`과 `Vary: Origin`을 붙이지 않는다.
     * 인증 실패/인가 실패 응답에서도 교차 출처 클라이언트가 상태 코드를 해석할 수 있도록 Security 예외 경로에서 호출한다.
     */
    fun applyResponseHeadersIfAllowed(
        request: HttpServletRequest,
        response: HttpServletResponse,
    ) {
        val origin = request.getHeader(HttpHeaders.ORIGIN)?.trim().orEmpty()
        if (origin.isBlank()) return
        if (!isCrossOriginRequest(request)) return

        val allowedOrigin = configuration.checkOrigin(origin) ?: return
        response.setHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN, allowedOrigin)
        if (configuration.allowCredentials == true) {
            response.setHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_CREDENTIALS, "true")
        }
        appendVaryHeader(response, "Origin")
        appendVaryHeader(response, "Access-Control-Request-Method")
        appendVaryHeader(response, "Access-Control-Request-Headers")
    }

    /**
     * 현재 요청 origin 이외의 교차 출처를 허용하는 CORS 패턴이 하나라도 있는지 반환한다.
     * `false`면 이 호스트의 정상 응답은 `Origin` 헤더에 따라 달라지지 않으므로 CORS `Vary` 헤더가 불필요하다.
     */
    fun allowsAnyCrossOriginFor(request: HttpServletRequest): Boolean {
        val patterns = configuration.allowedOriginPatterns.orEmpty()
        if (patterns.isEmpty()) return false
        val requestOrigin = formatRequestOrigin(request) ?: return true
        return patterns.any { pattern ->
            pattern.contains('*') || !pattern.equals(requestOrigin, ignoreCase = true)
        }
    }

    /**
     * allowlist는 실제로 운영되는 origin(`custom.site.frontUrl`·`custom.site.backUrl`)에서만 만듭니다.
     * 쿠키 도메인 파생(`https://<cookieDomain>`·`https://www.<cookieDomain>`)은 넣지 않습니다.
     * 쿠키 도메인은 front/back의 공통 접미사라서, 파생하면 우리 소유가 아닌 상위 호스트의 origin이
     * allowlist에 들어옵니다.
     */
    private fun buildAllowedOriginPatterns(): List<String> {
        val isProd = environment.matchesProfiles("prod")
        val configuredOrigins =
            buildList {
                add(siteFrontUrl)
                add(siteBackUrl)
                if (!isProd) {
                    add("http://localhost:*")
                    add("http://127.0.0.1:*")
                }
            }

        return configuredOrigins
            .mapNotNull(::normalizeOriginPattern)
            .distinct()
    }

    private fun buildAllowedRequestHeaders(): List<String> =
        listOf(
            HttpHeaders.ACCEPT,
            HttpHeaders.AUTHORIZATION,
            HttpHeaders.CONTENT_TYPE,
            HttpHeaders.IF_NONE_MATCH,
            "Idempotency-Key",
            "Last-Event-ID",
            HttpHeaders.RANGE,
            ApiMutationCsrfGuardFilter.CSRF_PREFLIGHT_HEADER,
            "X-Request-ID",
        )

    private fun normalizeOriginPattern(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        val trimmed = raw.trim()
        if (trimmed.isBlank()) return null

        // localhost:* 패턴처럼 CORS 패턴 문법이 이미 포함된 값은 그대로 사용한다.
        if (trimmed.endsWith(":*")) return trimmed

        return runCatching {
            val uri = URI(trimmed)
            val scheme = uri.scheme?.lowercase().orEmpty()
            val host = uri.host?.lowercase().orEmpty()
            if (scheme.isBlank() || host.isBlank()) return@runCatching null
            val isDefaultPort =
                uri.port <= 0 ||
                    (scheme == "https" && uri.port == DEFAULT_HTTPS_PORT) ||
                    (scheme == "http" && uri.port == DEFAULT_HTTP_PORT)
            val portSuffix = if (isDefaultPort) "" else ":${uri.port}"
            "$scheme://$host$portSuffix"
        }.getOrNull()
    }

    private fun isCrossOriginRequest(request: HttpServletRequest): Boolean =
        runCatching { CorsUtils.isCorsRequest(request) }.getOrDefault(false)

    private fun formatRequestOrigin(request: HttpServletRequest): String? {
        val scheme =
            request.scheme
                ?.trim()
                ?.lowercase()
                .orEmpty()
        val host =
            request.serverName
                ?.trim()
                ?.lowercase()
                .orEmpty()
        if (scheme.isBlank() || host.isBlank()) return null

        val port = request.serverPort
        val isDefaultPort =
            port <= 0 ||
                (scheme == "https" && port == DEFAULT_HTTPS_PORT) ||
                (scheme == "http" && port == DEFAULT_HTTP_PORT)
        val formattedHost = if (host.contains(':') && !host.startsWith('[')) "[$host]" else host
        val portSuffix = if (isDefaultPort) "" else ":$port"
        return "$scheme://$formattedHost$portSuffix"
    }

    private fun appendVaryHeader(
        response: HttpServletResponse,
        token: String,
    ) {
        val tokens = linkedMapOf<String, String>()
        for (rawHeader in response.getHeaders(HttpHeaders.VARY)) {
            for (part in rawHeader.split(",")) {
                val trimmed = part.trim()
                if (trimmed.isNotEmpty()) {
                    tokens.putIfAbsent(trimmed.lowercase(), trimmed)
                }
            }
        }
        val normalizedKey = token.lowercase()
        if (tokens.containsKey(normalizedKey)) return
        tokens[normalizedKey] = token
        response.setHeader(HttpHeaders.VARY, tokens.values.joinToString(", "))
    }

    companion object {
        // 근거·제약 고정 값: HTTP/HTTPS 기본 포트(RFC 9110)로 Origin 정규화 시 생략한다.
        private const val DEFAULT_HTTP_PORT = 80
        private const val DEFAULT_HTTPS_PORT = 443
    }
}
