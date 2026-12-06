package com.back.global.security.config

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.springframework.http.HttpHeaders
import org.springframework.mock.env.MockEnvironment
import org.springframework.mock.web.MockHttpServletRequest
import org.springframework.mock.web.MockHttpServletResponse

@DisplayName("ApiCorsPolicy 테스트")
class ApiCorsPolicyTest {
    @Test
    @DisplayName("prod가 아니면 localhost origin 패턴을 허용한다")
    fun `non prod includes localhost origins`() {
        val environment = MockEnvironment().withProperty("spring.profiles.active", "dev")
        val policy =
            ApiCorsPolicy(
                environment = environment,
                siteFrontUrl = "https://blog.aquilaxk.site",
                siteBackUrl = "https://api.blog.aquilaxk.site",
            )

        val patterns = policy.corsConfiguration().allowedOriginPatterns.orEmpty()

        assertThat(patterns).contains(
            "https://blog.aquilaxk.site",
            "https://api.blog.aquilaxk.site",
            "http://localhost:*",
            "http://127.0.0.1:*",
        )
        assertThat(policy.isAllowedOrigin("https://blog.aquilaxk.site")).isTrue
        assertThat(policy.isAllowedOrigin("http://localhost:3000")).isTrue
        assertThat(policy.isAllowedOrigin("https://evil.example")).isFalse
    }

    @Test
    @DisplayName("prod에서 사이트 설정값이 비어 있어도 예외 없이 초기화된다")
    fun `prod initialization tolerates blank site config`() {
        val environment = MockEnvironment().withProperty("spring.profiles.active", "prod")
        val policy =
            ApiCorsPolicy(
                environment = environment,
                siteFrontUrl = "",
                siteBackUrl = "",
            )

        val patterns = policy.corsConfiguration().allowedOriginPatterns.orEmpty()

        assertThat(patterns).isEmpty()
    }

    @Test
    @DisplayName("allowlist는 frontUrl·backUrl에서만 만들고 쿠키 도메인 파생 origin을 만들지 않는다")
    fun `allowlist never derives origins from cookie domain`() {
        val environment =
            MockEnvironment()
                .withProperty("spring.profiles.active", "prod")
                // 쿠키 도메인이 어떤 값이든 allowlist는 그것에서 파생되지 않는다.
                // (ApiCorsPolicy는 더 이상 custom.site.cookieDomain을 주입받지 않는다)
                .withProperty("custom.site.cookieDomain", "blog.aquilaxk.site")
        val policy =
            ApiCorsPolicy(
                environment = environment,
                siteFrontUrl = "https://blog.aquilaxk.site",
                siteBackUrl = "https://api.blog.aquilaxk.site",
            )

        val patterns = policy.corsConfiguration().allowedOriginPatterns.orEmpty()

        assertThat(patterns).containsExactlyInAnyOrder(
            "https://blog.aquilaxk.site",
            "https://api.blog.aquilaxk.site",
        )
        // 제거된 파생 규칙이 만들던 origin: https://<cookieDomain> / https://www.<cookieDomain>
        assertThat(patterns).doesNotContain("https://www.blog.aquilaxk.site")
        assertThat(policy.isAllowedOrigin("https://www.blog.aquilaxk.site")).isFalse
    }

    @Test
    @DisplayName("쿠키 도메인이 apex로 잘못 설정돼도 타 서비스 origin이 allowlist에 들어가지 않는다")
    fun `apex cookie domain never leaks other service origins into allowlist`() {
        val environment =
            MockEnvironment()
                .withProperty("spring.profiles.active", "prod")
                // 오설정 시나리오: apex와 www는 타 서비스 소유다.
                .withProperty("custom.site.cookieDomain", "aquilaxk.site")
        val policy =
            ApiCorsPolicy(
                environment = environment,
                siteFrontUrl = "https://blog.aquilaxk.site",
                siteBackUrl = "https://api.blog.aquilaxk.site",
            )

        val patterns = policy.corsConfiguration().allowedOriginPatterns.orEmpty()

        assertThat(patterns).doesNotContain(
            "https://aquilaxk.site",
            "https://www.aquilaxk.site",
        )
        assertThat(policy.isAllowedOrigin("https://aquilaxk.site")).isFalse
        assertThat(policy.isAllowedOrigin("https://www.aquilaxk.site")).isFalse
    }

    @Test
    @DisplayName("prod에서 blog origin만 허용하고 apex·www·www.blog origin은 거부한다")
    fun `prod allows blog origin and rejects apex www origins`() {
        val environment = MockEnvironment().withProperty("spring.profiles.active", "prod")
        val policy =
            ApiCorsPolicy(
                environment = environment,
                siteFrontUrl = "https://blog.aquilaxk.site",
                siteBackUrl = "https://api.blog.aquilaxk.site",
            )

        assertThat(policy.isAllowedOrigin("https://blog.aquilaxk.site")).isTrue
        assertThat(policy.isAllowedOrigin("https://api.blog.aquilaxk.site")).isTrue

        assertThat(policy.isAllowedOrigin("https://aquilaxk.site")).isFalse
        assertThat(policy.isAllowedOrigin("https://www.aquilaxk.site")).isFalse
        assertThat(policy.isAllowedOrigin("https://www.blog.aquilaxk.site")).isFalse
        assertThat(policy.isAllowedOrigin("https://blog.aquilaxk.site.evil.example")).isFalse
        assertThat(policy.isAllowedOrigin("http://localhost:3000")).isFalse
    }

    @Test
    @DisplayName("credential CORS 요청 헤더는 운영에 필요한 명시 목록만 허용한다")
    fun `cors allowed headers use explicit production allowlist`() {
        val environment = MockEnvironment().withProperty("spring.profiles.active", "prod")
        val policy =
            ApiCorsPolicy(
                environment = environment,
                siteFrontUrl = "https://blog.aquilaxk.site",
                siteBackUrl = "https://api.blog.aquilaxk.site",
            )

        val allowedHeaders = policy.corsConfiguration().allowedHeaders.orEmpty()

        assertThat(allowedHeaders).containsExactlyInAnyOrder(
            "Accept",
            "Authorization",
            "Content-Type",
            "If-None-Match",
            "Idempotency-Key",
            "Last-Event-ID",
            "Range",
            "X-Aquila-CSRF",
            "X-Request-ID",
        )
        assertThat(allowedHeaders).doesNotContain(
            "*",
            "X-Forwarded-For",
            "X-Real-IP",
            "CF-Connecting-IP",
            "True-Client-IP",
        )
    }

    @Test
    @DisplayName("prod same-origin 구성에서는 allowsAnyCrossOriginFor가 false를 반환하고 same-origin 에러 응답에 CORS 헤더를 생략한다")
    fun `same origin prod config reports no cross origin allowance and omits error cors headers`() {
        val environment = MockEnvironment().withProperty("spring.profiles.active", "prod")
        val policy =
            ApiCorsPolicy(
                environment = environment,
                siteFrontUrl = "https://blog.aquilaxk.site:443",
                siteBackUrl = "https://blog.aquilaxk.site",
            )

        val sameOriginRequest =
            MockHttpServletRequest("GET", "/post/api/v1/posts/feed").apply {
                scheme = "https"
                isSecure = true
                serverName = "blog.aquilaxk.site"
                serverPort = 443
                addHeader(HttpHeaders.ORIGIN, "https://blog.aquilaxk.site")
            }

        assertThat(policy.corsConfiguration().allowedOriginPatterns).containsExactly("https://blog.aquilaxk.site")
        assertThat(policy.allowsAnyCrossOriginFor(sameOriginRequest)).isFalse()

        val sameOriginResponse = MockHttpServletResponse()
        policy.applyResponseHeadersIfAllowed(sameOriginRequest, sameOriginResponse)
        assertThat(sameOriginResponse.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN)).isNull()
        assertThat(sameOriginResponse.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_CREDENTIALS)).isNull()
        assertThat(sameOriginResponse.getHeader(HttpHeaders.VARY)).isNull()
    }

    @Test
    @DisplayName("분리 호스트 또는 dev 와일드카드 구성에서는 allowsAnyCrossOriginFor가 true를 반환한다")
    fun `split host and dev wildcard configs report cross origin allowance`() {
        val splitProdPolicy =
            ApiCorsPolicy(
                environment = MockEnvironment().withProperty("spring.profiles.active", "prod"),
                siteFrontUrl = "https://blog.aquilaxk.site",
                siteBackUrl = "https://api.blog.aquilaxk.site",
            )
        val apiRequest =
            MockHttpServletRequest("GET", "/post/api/v1/posts/feed").apply {
                scheme = "https"
                isSecure = true
                serverName = "api.blog.aquilaxk.site"
                serverPort = 443
            }

        assertThat(splitProdPolicy.allowsAnyCrossOriginFor(apiRequest)).isTrue()

        val devPolicy =
            ApiCorsPolicy(
                environment = MockEnvironment().withProperty("spring.profiles.active", "dev"),
                siteFrontUrl = "http://localhost:3000",
                siteBackUrl = "http://localhost:3000",
            )
        val devRequest =
            MockHttpServletRequest("GET", "/post/api/v1/posts/feed").apply {
                scheme = "http"
                serverName = "localhost"
                serverPort = 3000
            }

        assertThat(devPolicy.allowsAnyCrossOriginFor(devRequest)).isTrue()
    }

    @Test
    @DisplayName("교차 출처 에러 응답에 CORS Vary를 추가할 때 기존 다중 Vary 헤더를 보존하고 대소문자 중복을 제거한다")
    fun `applyResponseHeadersIfAllowed preserves multiple existing vary headers`() {
        val policy =
            ApiCorsPolicy(
                environment = MockEnvironment().withProperty("spring.profiles.active", "prod"),
                siteFrontUrl = "https://blog.aquilaxk.site",
                siteBackUrl = "https://api.blog.aquilaxk.site",
            )
        val crossOriginRequest =
            MockHttpServletRequest("GET", "/post/api/v1/adm/secret").apply {
                scheme = "https"
                isSecure = true
                serverName = "api.blog.aquilaxk.site"
                serverPort = 443
                addHeader(HttpHeaders.ORIGIN, "https://blog.aquilaxk.site")
            }
        val response =
            MockHttpServletResponse().apply {
                addHeader(HttpHeaders.VARY, "Authorization")
                addHeader(HttpHeaders.VARY, "Cookie, origin")
            }

        policy.applyResponseHeadersIfAllowed(crossOriginRequest, response)

        assertThat(response.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN)).isEqualTo("https://blog.aquilaxk.site")
        assertThat(response.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_CREDENTIALS)).isEqualTo("true")
        val varyTokens =
            response
                .getHeaders(HttpHeaders.VARY)
                .flatMap { it.split(",") }
                .map { it.trim() }
                .filter { it.isNotEmpty() }
        assertThat(varyTokens).containsExactly(
            "Authorization",
            "Cookie",
            "origin",
            "Access-Control-Request-Method",
            "Access-Control-Request-Headers",
        )
    }

    @Test
    @DisplayName("SameOriginAwareCorsProcessor는 config가 null이면 통과하고 비정상 Origin 헤더는 기본 프로세서에 Fail-Closed 위임한다")
    fun `same origin aware cors processor handles null config and malformed origin header`() {
        val policy =
            ApiCorsPolicy(
                environment = MockEnvironment().withProperty("spring.profiles.active", "prod"),
                siteFrontUrl = "https://blog.aquilaxk.site",
                siteBackUrl = "https://blog.aquilaxk.site",
            )
        val processor = SameOriginAwareCorsProcessor(policy)

        val plainRequest = MockHttpServletRequest("GET", "/post/api/v1/posts/feed")
        val nullConfigResponse = MockHttpServletResponse()
        assertThat(processor.processRequest(null, plainRequest, nullConfigResponse)).isTrue()
        assertThat(nullConfigResponse.getHeader(HttpHeaders.VARY)).isNull()

        val malformedOriginRequest =
            MockHttpServletRequest("GET", "/post/api/v1/posts/feed").apply {
                scheme = "https"
                isSecure = true
                serverName = "blog.aquilaxk.site"
                serverPort = 443
                addHeader(HttpHeaders.ORIGIN, "http://[invalid")
            }
        val malformedOriginResponse = MockHttpServletResponse()
        val config = policy.corsConfiguration()

        assertThat(processor.processRequest(config, malformedOriginRequest, malformedOriginResponse)).isFalse()
        assertThat(malformedOriginResponse.status).isEqualTo(403)
        assertThat(malformedOriginResponse.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN)).isNull()
    }
}
