package com.back.support

import com.back.global.security.config.ApiCorsPolicy
import com.back.global.security.config.ApiDefaultCacheControlFilter
import com.back.global.security.config.ApiRateLimitBackstopFilter
import com.back.global.security.config.ApiRuntimeBoundaryFilter
import com.back.global.security.config.SameOriginAwareCorsProcessor
import com.back.global.security.config.SecurityConfig
import com.back.global.web.application.ClientIpResolver
import com.back.global.web.config.RequestCorrelationFilter
import com.back.global.web.config.TrustedProxyForwardedProtoFilter
import jakarta.servlet.ServletContext
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.http.converter.autoconfigure.HttpMessageConvertersAutoConfiguration
import org.springframework.boot.jackson.autoconfigure.JacksonAutoConfiguration
import org.springframework.boot.security.autoconfigure.SecurityAutoConfiguration
import org.springframework.boot.security.autoconfigure.web.servlet.SecurityFilterAutoConfiguration
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.server.LocalServerPort
import org.springframework.boot.tomcat.servlet.TomcatServletWebServerFactory
import org.springframework.boot.web.error.ErrorPage
import org.springframework.boot.webmvc.autoconfigure.DispatcherServletAutoConfiguration
import org.springframework.boot.webmvc.autoconfigure.WebMvcAutoConfiguration
import org.springframework.boot.webmvc.autoconfigure.error.ErrorMvcAutoConfiguration
import org.springframework.boot.webmvc.error.ErrorController
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.context.annotation.Import
import org.springframework.context.support.PropertySourcesPlaceholderConfigurer
import org.springframework.core.env.Environment
import org.springframework.http.CacheControl
import org.springframework.http.HttpHeaders
import org.springframework.http.ResponseEntity
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity
import org.springframework.security.web.FilterChainProxy
import org.springframework.test.context.ActiveProfiles
import org.springframework.test.context.TestPropertySource
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.RestController
import org.springframework.web.filter.CorsFilter
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.net.Socket
import java.nio.charset.StandardCharsets
import java.util.concurrent.TimeUnit

@SpringBootTest(
    classes = [SameOriginCorsEmbeddedTomcatTest.EmbeddedTomcatApp::class],
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
)
@ActiveProfiles("prod")
@TestPropertySource(
    properties = [
        "server.forward-headers-strategy=none",
        "custom.runtime.apiMode=all",
        "custom.security.apiRateLimit.enabled=false",
    ],
)
@DisplayName("임베디드 Tomcat 실구동 same-origin 무-CORS 및 서블릿 필터 체인 계약 테스트")
class SameOriginCorsEmbeddedTomcatTest {
    @LocalServerPort
    private var port: Int = 0

    @Autowired
    private lateinit var servletContext: ServletContext

    @Autowired
    private lateinit var filterChainProxy: FilterChainProxy

    @Configuration(proxyBeanMethods = false)
    @EnableWebSecurity
    @Import(
        JacksonAutoConfiguration::class,
        HttpMessageConvertersAutoConfiguration::class,
        DispatcherServletAutoConfiguration::class,
        WebMvcAutoConfiguration::class,
        ErrorMvcAutoConfiguration::class,
        SecurityAutoConfiguration::class,
        SecurityFilterAutoConfiguration::class,
        SecurityConfig::class,
        RequestCorrelationFilter::class,
        TrustedProxyForwardedProtoFilter::class,
        ApiRuntimeBoundaryFilter::class,
        ApiRateLimitBackstopFilter::class,
        ApiDefaultCacheControlFilter::class,
        ClientIpResolver::class,
        SameOriginCorsContractWebMvcTestSupport.BaseTestBeans::class,
        EmbeddedTomcatProbeController::class,
    )
    class EmbeddedTomcatApp {
        @Bean
        fun servletWebServerFactory(): TomcatServletWebServerFactory =
            TomcatServletWebServerFactory(0).apply {
                addErrorPages(ErrorPage("/error"))
            }

        @Bean
        fun apiCorsPolicy(environment: Environment): ApiCorsPolicy =
            ApiCorsPolicy(
                environment = environment,
                siteFrontUrl = "https://blog.aquilaxk.site",
                siteBackUrl = "https://blog.aquilaxk.site",
            )

        companion object {
            @Bean
            @JvmStatic
            fun propertySourcesPlaceholderConfigurer(): PropertySourcesPlaceholderConfigurer = PropertySourcesPlaceholderConfigurer()
        }
    }

    @RestController
    class EmbeddedTomcatProbeController : ErrorController {
        @GetMapping("/post/api/v1/posts/feed")
        fun feed(
            request: HttpServletRequest,
            response: HttpServletResponse,
        ): ResponseEntity<Map<String, Any>> {
            response.addHeader(HttpHeaders.VARY, HttpHeaders.AUTHORIZATION)
            response.addHeader(HttpHeaders.VARY, HttpHeaders.COOKIE)
            return ResponseEntity
                .ok()
                .cacheControl(CacheControl.maxAge(0, TimeUnit.SECONDS).sMaxAge(60, TimeUnit.SECONDS).cachePublic())
                .body(
                    mapOf(
                        "scheme" to request.scheme,
                        "secure" to request.isSecure,
                        "serverPort" to request.serverPort,
                        "requestUrl" to request.requestURL.toString(),
                    ),
                )
        }

        @GetMapping("/post/api/v1/adm/secret")
        fun adminSecret(): String = "secret"

        @GetMapping("/post/api/v1/posts/sitemap")
        fun boom(response: HttpServletResponse) {
            response.sendError(HttpServletResponse.SC_INTERNAL_SERVER_ERROR, "boom")
        }

        @GetMapping("/error")
        fun errorProbe(request: HttpServletRequest): ResponseEntity<Map<String, Any>> =
            ResponseEntity
                .internalServerError()
                .body(
                    mapOf(
                        "dispatcherType" to request.dispatcherType.name,
                        "scheme" to request.scheme,
                        "secure" to request.isSecure,
                        "serverPort" to request.serverPort,
                    ),
                )
    }

    @Test
    @DisplayName("CorsFilter는 서블릿 체인에 중복 등록되지 않고 SecurityFilterChain 안에서 SameOriginAwareCorsProcessor 1회만 등록된다")
    fun `cors filter is registered once inside security filter chain with same origin processor`() {
        val servletCorsFilters =
            servletContext.filterRegistrations.values.filter { registration ->
                registration.className == CorsFilter::class.java.name
            }
        assertThat(servletCorsFilters).isEmpty()

        val securityCorsFilters =
            filterChainProxy.filterChains
                .flatMap { it.filters }
                .filterIsInstance<CorsFilter>()
        assertThat(securityCorsFilters).hasSize(1)

        val processorField = CorsFilter::class.java.getDeclaredField("processor").apply { isAccessible = true }
        assertThat(processorField.get(securityCorsFilters.single())).isInstanceOf(SameOriginAwareCorsProcessor::class.java)
    }

    @Test
    @DisplayName("실제 Tomcat에서 신뢰 프록시 same-origin GET은 CORS·Vary: Origin 없이 공개 캐시 헤더를 유지한다")
    fun `real tomcat same origin get omits cors and vary origin while preserving cache vary`() {
        val response =
            sendRawHttp(
                method = "GET",
                path = "/post/api/v1/posts/feed",
                headers =
                    listOf(
                        "Host" to "blog.aquilaxk.site",
                        "X-Forwarded-Proto" to "https",
                        "X-Forwarded-Port" to "443",
                        "Origin" to "https://blog.aquilaxk.site",
                    ),
            )

        assertThat(response.statusCode).isEqualTo(200)
        assertThat(response.headerValues("access-control-allow-origin")).isEmpty()
        assertThat(response.headerValues("access-control-allow-credentials")).isEmpty()
        val varyTokens = response.varyTokens()
        assertThat(varyTokens).contains("Authorization", "Cookie")
        assertThat(varyTokens.map { it.lowercase() }).doesNotContain(
            "origin",
            "access-control-request-method",
            "access-control-request-headers",
        )
        assertThat(response.body)
            .contains("\"scheme\":\"https\"")
            .contains("\"secure\":true")
            .contains("\"serverPort\":443")
    }

    @Test
    @DisplayName("실제 Tomcat에서 same-origin OPTIONS preflight는 200 OK와 무-CORS·무-Vary 응답을 반환한다")
    fun `real tomcat same origin options preflight returns 200 without cors headers`() {
        val response =
            sendRawHttp(
                method = "OPTIONS",
                path = "/post/api/v1/posts/images",
                headers =
                    listOf(
                        "Host" to "blog.aquilaxk.site",
                        "X-Forwarded-Proto" to "https",
                        "X-Forwarded-Port" to "443",
                        "Origin" to "https://blog.aquilaxk.site",
                        "Access-Control-Request-Method" to "POST",
                        "Access-Control-Request-Headers" to "content-type,x-aquila-csrf",
                    ),
            )

        assertThat(response.statusCode).isEqualTo(200)
        assertThat(response.headerValues("access-control-allow-origin")).isEmpty()
        assertThat(response.headerValues("access-control-allow-credentials")).isEmpty()
        assertThat(response.varyTokens()).isEmpty()
    }

    @Test
    @DisplayName("실제 Tomcat에서 악성 외부 Origin의 GET과 OPTIONS preflight는 모두 403 Invalid CORS request로 차단된다")
    fun `real tomcat rejects disallowed cross origin get and options with 403`() {
        val getResponse =
            sendRawHttp(
                method = "GET",
                path = "/post/api/v1/posts/feed",
                headers =
                    listOf(
                        "Host" to "blog.aquilaxk.site",
                        "X-Forwarded-Proto" to "https",
                        "X-Forwarded-Port" to "443",
                        "Origin" to "https://evil.example",
                    ),
            )
        assertThat(getResponse.statusCode).isEqualTo(403)
        assertThat(getResponse.body).contains("Invalid CORS request")
        assertThat(getResponse.headerValues("access-control-allow-origin")).isEmpty()

        val optionsResponse =
            sendRawHttp(
                method = "OPTIONS",
                path = "/post/api/v1/posts/images",
                headers =
                    listOf(
                        "Host" to "blog.aquilaxk.site",
                        "X-Forwarded-Proto" to "https",
                        "X-Forwarded-Port" to "443",
                        "Origin" to "https://evil.example",
                        "Access-Control-Request-Method" to "POST",
                    ),
            )
        assertThat(optionsResponse.statusCode).isEqualTo(403)
        assertThat(optionsResponse.body).contains("Invalid CORS request")
        assertThat(optionsResponse.headerValues("access-control-allow-origin")).isEmpty()
    }

    @Test
    @DisplayName("실제 Tomcat에서 same-origin 401, 프록시 경유 Prometheus 차단, ERROR dispatch 스킴 복원이 모두 유지된다")
    fun `real tomcat preserves unauthorized no cors, prometheus xff guard, and error dispatch scheme`() {
        val unauthorizedResponse =
            sendRawHttp(
                method = "GET",
                path = "/post/api/v1/adm/secret",
                headers =
                    listOf(
                        "Host" to "blog.aquilaxk.site",
                        "X-Forwarded-Proto" to "https",
                        "X-Forwarded-Port" to "443",
                        "Origin" to "https://blog.aquilaxk.site",
                    ),
            )
        assertThat(unauthorizedResponse.statusCode).isEqualTo(401)
        assertThat(unauthorizedResponse.headerValues("access-control-allow-origin")).isEmpty()
        assertThat(unauthorizedResponse.headerValues("access-control-allow-credentials")).isEmpty()

        val prometheusResponse =
            sendRawHttp(
                method = "GET",
                path = "/actuator/prometheus",
                headers =
                    listOf(
                        "Host" to "blog.aquilaxk.site",
                        "X-Forwarded-Proto" to "https",
                        "X-Forwarded-Port" to "443",
                        "X-Forwarded-For" to "127.0.0.1",
                    ),
            )
        assertThat(prometheusResponse.statusCode).isEqualTo(401)

        val errorDispatchResponse =
            sendRawHttp(
                method = "GET",
                path = "/post/api/v1/posts/sitemap",
                headers =
                    listOf(
                        "Host" to "blog.aquilaxk.site",
                        "X-Forwarded-Proto" to "https",
                        "X-Forwarded-Port" to "443",
                        "Origin" to "https://blog.aquilaxk.site",
                    ),
            )
        assertThat(errorDispatchResponse.statusCode).isEqualTo(500)
        assertThat(errorDispatchResponse.headerValues("access-control-allow-origin")).isEmpty()
        assertThat(errorDispatchResponse.body)
            .contains("\"dispatcherType\":\"ERROR\"")
            .contains("\"scheme\":\"https\"")
            .contains("\"secure\":true")
            .contains("\"serverPort\":443")
    }

    private data class RawHttpResponse(
        val statusCode: Int,
        val headers: Map<String, List<String>>,
        val body: String,
    ) {
        fun headerValues(name: String): List<String> = headers[name.lowercase()].orEmpty()

        fun varyTokens(): List<String> =
            headerValues("vary")
                .flatMap { it.split(",") }
                .map { it.trim() }
                .filter { it.isNotEmpty() }
    }

    private fun sendRawHttp(
        method: String,
        path: String,
        headers: List<Pair<String, String>>,
    ): RawHttpResponse {
        Socket("127.0.0.1", port).use { socket ->
            socket.soTimeout = 5_000
            val requestText =
                buildString {
                    append(method).append(' ').append(path).append(" HTTP/1.1\r\n")
                    for ((name, value) in headers) {
                        append(name).append(": ").append(value).append("\r\n")
                    }
                    append("Connection: close\r\n\r\n")
                }
            socket.getOutputStream().write(requestText.toByteArray(StandardCharsets.ISO_8859_1))
            socket.getOutputStream().flush()

            val input = BufferedInputStream(socket.getInputStream())
            val rawBytes = ByteArrayOutputStream()
            val buffer = ByteArray(4096)
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                rawBytes.write(buffer, 0, read)
            }
            val raw = rawBytes.toString(StandardCharsets.UTF_8)
            val splitIndex = raw.indexOf("\r\n\r\n")
            require(splitIndex >= 0) { "Malformed HTTP response: $raw" }
            val headLines = raw.substring(0, splitIndex).split("\r\n")
            val statusCode = headLines.first().split(' ')[1].toInt()
            val parsedHeaders = linkedMapOf<String, MutableList<String>>()
            for (line in headLines.drop(1)) {
                val colon = line.indexOf(':')
                if (colon > 0) {
                    val key = line.substring(0, colon).trim().lowercase()
                    val value = line.substring(colon + 1).trim()
                    parsedHeaders.getOrPut(key) { mutableListOf() }.add(value)
                }
            }
            val body = raw.substring(splitIndex + 4)
            return RawHttpResponse(statusCode = statusCode, headers = parsedHeaders, body = body)
        }
    }
}
