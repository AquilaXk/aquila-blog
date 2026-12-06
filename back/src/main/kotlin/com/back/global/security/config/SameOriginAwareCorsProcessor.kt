package com.back.global.security.config

import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.web.cors.CorsConfiguration
import org.springframework.web.cors.CorsUtils
import org.springframework.web.cors.DefaultCorsProcessor

/**
 * same-origin 전용 구성에서 불필요한 `Vary: Origin` 응답 오염을 방지하는 CORS 프로세서다.
 *
 * Spring 기본 `DefaultCorsProcessor`는 `CorsUtils.isCorsRequest` 판정 이전에
 * `Vary: Origin`, `Access-Control-Request-Method`, `Access-Control-Request-Headers`를
 * 무조건 추가한다. 현재 요청 origin 외에 허용된 cross-origin이 전혀 없고 요청도 same-origin이면
 * 응답이 `Origin`에 따라 달라지지 않으므로 해당 `Vary` 헤더를 생략해 공개 캐시 효율을 유지한다.
 */
class SameOriginAwareCorsProcessor(
    private val apiCorsPolicy: ApiCorsPolicy,
) : DefaultCorsProcessor() {
    override fun processRequest(
        config: CorsConfiguration?,
        request: HttpServletRequest,
        response: HttpServletResponse,
    ): Boolean {
        if (config == null) {
            return true
        }
        val isCrossOrigin =
            try {
                CorsUtils.isCorsRequest(request)
            } catch (_: IllegalArgumentException) {
                // 비정상 Origin URI는 DefaultCorsProcessor에 위임해 403 Invalid CORS request로 Fail-Closed 거부한다.
                return super.processRequest(config, request, response)
            }

        if (!isCrossOrigin && !apiCorsPolicy.allowsAnyCrossOriginFor(request)) {
            return true
        }

        return super.processRequest(config, request, response)
    }
}
