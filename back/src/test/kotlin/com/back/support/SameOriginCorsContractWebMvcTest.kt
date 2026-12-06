package com.back.support

import com.back.boundedContexts.cloud.config.CloudSecurityConfigurer
import com.back.boundedContexts.member.application.service.ActorApplicationService
import com.back.boundedContexts.member.application.service.CanonicalAdminPolicy
import com.back.boundedContexts.member.config.MemberSecurityConfigurer
import com.back.boundedContexts.member.config.shared.AuthSecurityConfigurer
import com.back.boundedContexts.member.subContexts.session.application.port.input.MemberSessionUseCase
import com.back.boundedContexts.post.config.PostSecurityConfigurer
import com.back.global.app.AdminProperties
import com.back.global.observability.ErrorMetrics
import com.back.global.security.application.AuthIpSecurityService
import com.back.global.security.application.AuthSecurityEventService
import com.back.global.security.config.AccessTokenAuthenticationHandler
import com.back.global.security.config.ApiCorsPolicy
import com.back.global.security.config.ApiKeyAuthorityRefreshHandler
import com.back.global.security.config.AuthIpSecurityVerifier
import com.back.global.security.config.AuthTokenExtractor
import com.back.global.security.config.CustomAuthenticationFilter
import com.back.global.security.config.MemberSessionAuthenticationResolver
import com.back.global.security.config.PublicApiRequestMatcher
import com.back.global.security.config.RefreshTokenAuthenticationHandler
import com.back.global.security.config.SecurityConfig
import com.back.global.security.config.SecurityContextAuthenticationWriter
import com.back.global.web.ErrorResponseWriter
import com.back.global.web.application.AuthCookieService
import com.back.global.web.application.ClientIpResolver
import com.back.global.web.application.Rq
import com.back.global.web.config.TrustedProxyForwardedProtoFilter
import io.micrometer.core.instrument.MeterRegistry
import io.micrometer.core.instrument.simple.SimpleMeterRegistry
import jakarta.servlet.http.HttpServletRequest
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.mockito.Mockito.mock
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.TestComponent
import org.springframework.boot.test.context.TestConfiguration
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Import
import org.springframework.core.env.Environment
import org.springframework.data.jpa.mapping.JpaMetamodelMappingContext
import org.springframework.http.HttpHeaders
import org.springframework.test.context.ActiveProfiles
import org.springframework.test.context.TestPropertySource
import org.springframework.test.context.bean.override.mockito.MockitoBean
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.get
import org.springframework.test.web.servlet.options
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.RestController
import tools.jackson.databind.ObjectMapper

@WebMvcTest(controllers = [SameOriginCorsContractWebMvcTestSupport.ProbeController::class])
@Import(
    SecurityConfig::class,
    TrustedProxyForwardedProtoFilter::class,
    ClientIpResolver::class,
    SameOriginCorsContractWebMvcTestSupport.ProbeController::class,
    SameOriginCorsContractWebMvcTestSupport.BaseTestBeans::class,
)
@TestPropertySource(
    properties = [
        "custom.security.apiRateLimit.enabled=false",
    ],
)
abstract class SameOriginCorsContractWebMvcTestSupport {
    @Autowired
    protected lateinit var mvc: MockMvc

    @MockitoBean(name = "jpaMappingContext")
    protected lateinit var jpaMappingContext: JpaMetamodelMappingContext

    @RestController
    @TestComponent
    class ProbeController {
        @GetMapping("/post/api/v1/posts/feed")
        fun feed(request: HttpServletRequest): Map<String, Any> =
            mapOf(
                "scheme" to request.scheme,
                "secure" to request.isSecure,
                "serverPort" to request.serverPort,
            )

        @GetMapping("/post/api/v1/adm/secret")
        fun adminSecret(): String = "secret"
    }

    @TestConfiguration
    class BaseTestBeans {
        @Bean
        fun authSecurityConfigurer(): AuthSecurityConfigurer = AuthSecurityConfigurer()

        @Bean
        fun memberSecurityConfigurer(): MemberSecurityConfigurer = MemberSecurityConfigurer()

        @Bean
        fun postSecurityConfigurer(): PostSecurityConfigurer = PostSecurityConfigurer()

        @Bean
        fun cloudSecurityConfigurer(): CloudSecurityConfigurer = CloudSecurityConfigurer()

        @Bean
        fun publicApiRequestMatcher(
            authSecurityConfigurer: AuthSecurityConfigurer,
            memberSecurityConfigurer: MemberSecurityConfigurer,
            postSecurityConfigurer: PostSecurityConfigurer,
            cloudSecurityConfigurer: CloudSecurityConfigurer,
        ): PublicApiRequestMatcher =
            PublicApiRequestMatcher(
                listOf(
                    authSecurityConfigurer,
                    memberSecurityConfigurer,
                    postSecurityConfigurer,
                    cloudSecurityConfigurer,
                ),
            )

        @Bean
        fun meterRegistry(): MeterRegistry = SimpleMeterRegistry()

        @Bean
        fun errorMetrics(meterRegistry: MeterRegistry): ErrorMetrics = ErrorMetrics(meterRegistry)

        @Bean
        fun errorResponseWriter(
            objectMapper: ObjectMapper,
            errorMetrics: ErrorMetrics,
        ): ErrorResponseWriter = ErrorResponseWriter(objectMapper, errorMetrics)

        @Bean
        fun customAuthenticationFilter(
            apiCorsPolicy: ApiCorsPolicy,
            environment: Environment,
            errorResponseWriter: ErrorResponseWriter,
            publicApiRequestMatcher: PublicApiRequestMatcher,
        ): CustomAuthenticationFilter {
            val rq = mock(Rq::class.java)
            val actorApplicationService = mock(ActorApplicationService::class.java)
            val memberSessionUseCase = mock(MemberSessionUseCase::class.java)
            val authCookieService = mock(AuthCookieService::class.java)
            val securityContextAuthenticationWriter = SecurityContextAuthenticationWriter()
            val canonicalAdminPolicy = CanonicalAdminPolicy(AdminProperties(email = "admin@test.com"))
            val memberSessionAuthenticationResolver =
                MemberSessionAuthenticationResolver(
                    memberSessionUseCase = memberSessionUseCase,
                    authCookieService = authCookieService,
                )
            val authIpSecurityVerifier =
                AuthIpSecurityVerifier(
                    mock(AuthIpSecurityService::class.java),
                    mock(AuthSecurityEventService::class.java),
                    authCookieService,
                    memberSessionUseCase,
                )
            val apiKeyAuthorityRefreshHandler =
                ApiKeyAuthorityRefreshHandler(
                    actorApplicationService = actorApplicationService,
                    memberSessionUseCase = memberSessionUseCase,
                    authCookieService = authCookieService,
                    authIpSecurityVerifier = authIpSecurityVerifier,
                    securityContextAuthenticationWriter = securityContextAuthenticationWriter,
                    memberSessionAuthenticationResolver = memberSessionAuthenticationResolver,
                    rq = rq,
                    canonicalAdminPolicy = canonicalAdminPolicy,
                )
            val accessTokenAuthenticationHandler =
                AccessTokenAuthenticationHandler(
                    actorApplicationService = actorApplicationService,
                    memberSessionUseCase = memberSessionUseCase,
                    authIpSecurityVerifier = authIpSecurityVerifier,
                    securityContextAuthenticationWriter = securityContextAuthenticationWriter,
                    memberSessionAuthenticationResolver = memberSessionAuthenticationResolver,
                    apiKeyAuthorityRefreshHandler = apiKeyAuthorityRefreshHandler,
                    canonicalAdminPolicy = canonicalAdminPolicy,
                )
            val refreshTokenAuthenticationHandler =
                RefreshTokenAuthenticationHandler(
                    actorApplicationService = actorApplicationService,
                    memberSessionUseCase = memberSessionUseCase,
                    authCookieService = authCookieService,
                    authIpSecurityVerifier = authIpSecurityVerifier,
                    securityContextAuthenticationWriter = securityContextAuthenticationWriter,
                    memberSessionAuthenticationResolver = memberSessionAuthenticationResolver,
                    rq = rq,
                    canonicalAdminPolicy = canonicalAdminPolicy,
                )
            return CustomAuthenticationFilter(
                authTokenExtractor = AuthTokenExtractor(rq),
                accessTokenAuthenticationHandler = accessTokenAuthenticationHandler,
                refreshTokenAuthenticationHandler = refreshTokenAuthenticationHandler,
                clientIpResolver = mock(ClientIpResolver::class.java),
                errorResponseWriter = errorResponseWriter,
                publicApiRequestMatcher = publicApiRequestMatcher,
                apiCorsPolicy = apiCorsPolicy,
                environment = environment,
            )
        }
    }
}

@ActiveProfiles("prod")
@Import(SameOriginProdCorsContractWebMvcTest.ProdSameOriginCorsBean::class)
@DisplayName("prod same-origin 무-CORS 및 신뢰 프록시 스킴 계약 테스트")
class SameOriginProdCorsContractWebMvcTest : SameOriginCorsContractWebMvcTestSupport() {
    @TestConfiguration
    class ProdSameOriginCorsBean {
        @Bean
        fun apiCorsPolicy(environment: Environment): ApiCorsPolicy =
            ApiCorsPolicy(
                environment = environment,
                siteFrontUrl = "https://blog.aquilaxk.site",
                siteBackUrl = "https://blog.aquilaxk.site",
            )
    }

    @Test
    @DisplayName("신뢰 프록시 경유 same-origin GET은 CORS 헤더와 Vary: Origin 없이 200을 반환한다")
    fun `trusted proxy same origin get omits cors and vary origin headers`() {
        val response =
            mvc
                .get("/post/api/v1/posts/feed") {
                    with { req ->
                        req.scheme = "http"
                        req.isSecure = false
                        req.serverName = "blog.aquilaxk.site"
                        req.serverPort = 80
                        req.remoteAddr = "172.18.0.2"
                        req
                    }
                    header("X-Forwarded-Proto", "https")
                    header("X-Forwarded-Port", "443")
                    header(HttpHeaders.ORIGIN, "https://blog.aquilaxk.site")
                }.andExpect {
                    status { isOk() }
                }.andReturn()
                .response

        assertThat(response.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN)).isNull()
        assertThat(response.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_CREDENTIALS)).isNull()
        assertThat(response.getHeaders(HttpHeaders.VARY)).isEmpty()
        assertThat(response.contentAsString).contains("\"scheme\":\"https\"").contains("\"secure\":true")
    }

    @Test
    @DisplayName("신뢰 프록시 경유 Origin 없는 공개 GET도 불필요한 Vary: Origin을 붙이지 않는다")
    fun `trusted proxy public get without origin omits vary origin`() {
        val response =
            mvc
                .get("/post/api/v1/posts/feed") {
                    with { req ->
                        req.scheme = "http"
                        req.isSecure = false
                        req.serverName = "blog.aquilaxk.site"
                        req.serverPort = 80
                        req.remoteAddr = "172.18.0.2"
                        req
                    }
                    header("X-Forwarded-Proto", "https")
                    header("X-Forwarded-Port", "443")
                }.andExpect {
                    status { isOk() }
                }.andReturn()
                .response

        assertThat(response.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN)).isNull()
        assertThat(response.getHeaders(HttpHeaders.VARY)).isEmpty()
    }

    @Test
    @DisplayName("신뢰 프록시 경유 same-origin OPTIONS preflight는 200으로 응답하고 CORS 헤더를 생략한다")
    fun `trusted proxy same origin options preflight succeeds without cors headers`() {
        val response =
            mvc
                .options("/post/api/v1/posts/images") {
                    with { req ->
                        req.scheme = "http"
                        req.isSecure = false
                        req.serverName = "blog.aquilaxk.site"
                        req.serverPort = 80
                        req.remoteAddr = "172.18.0.2"
                        req
                    }
                    header("X-Forwarded-Proto", "https")
                    header("X-Forwarded-Port", "443")
                    header(HttpHeaders.ORIGIN, "https://blog.aquilaxk.site")
                    header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "POST")
                    header(HttpHeaders.ACCESS_CONTROL_REQUEST_HEADERS, "content-type,x-aquila-csrf")
                }.andExpect {
                    status { isOk() }
                }.andReturn()
                .response

        assertThat(response.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN)).isNull()
        assertThat(response.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_CREDENTIALS)).isNull()
        assertThat(response.getHeaders(HttpHeaders.VARY)).isEmpty()
    }

    @Test
    @DisplayName("외부 악성 Origin과 스킴 다운그레이드 Origin은 403 Invalid CORS request로 차단한다")
    fun `disallowed cross origin and scheme downgrade requests are rejected with 403`() {
        for (origin in listOf(
            "https://evil.example",
            "https://aquilaxk.site",
            "https://www.aquilaxk.site",
            "http://blog.aquilaxk.site",
            "null",
            "http://[bad",
        )) {
            val response =
                mvc
                    .get("/post/api/v1/posts/feed") {
                        with { req ->
                            req.scheme = "http"
                            req.isSecure = false
                            req.serverName = "blog.aquilaxk.site"
                            req.serverPort = 80
                            req.remoteAddr = "172.18.0.2"
                            req
                        }
                        header("X-Forwarded-Proto", "https")
                        header("X-Forwarded-Port", "443")
                        header(HttpHeaders.ORIGIN, origin)
                    }.andExpect {
                        status { isForbidden() }
                    }.andReturn()
                    .response

            assertThat(response.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN)).isNull()
        }
    }

    @Test
    @DisplayName("신뢰 프록시 경유 same-origin 401 응답에도 불필요한 CORS 헤더를 붙이지 않는다")
    fun `same origin unauthorized response omits cors headers`() {
        val response =
            mvc
                .get("/post/api/v1/adm/secret") {
                    with { req ->
                        req.scheme = "http"
                        req.isSecure = false
                        req.serverName = "blog.aquilaxk.site"
                        req.serverPort = 80
                        req.remoteAddr = "172.18.0.2"
                        req
                    }
                    header("X-Forwarded-Proto", "https")
                    header("X-Forwarded-Port", "443")
                    header(HttpHeaders.ORIGIN, "https://blog.aquilaxk.site")
                }.andExpect {
                    status { isUnauthorized() }
                }.andReturn()
                .response

        assertThat(response.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN)).isNull()
        assertThat(response.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_CREDENTIALS)).isNull()
    }

    @Test
    @DisplayName("비신뢰 외부 피어의 X-Forwarded-Proto 스푸핑으로는 request.isSecure를 승격할 수 없다")
    fun `untrusted peer cannot spoof forwarded proto`() {
        val response =
            mvc
                .get("/post/api/v1/posts/feed") {
                    with { req ->
                        req.scheme = "http"
                        req.isSecure = false
                        req.serverName = "blog.aquilaxk.site"
                        req.serverPort = 8080
                        req.remoteAddr = "203.0.113.99"
                        req
                    }
                    header("X-Forwarded-Proto", "https")
                    header("X-Forwarded-Port", "443")
                }.andExpect {
                    status { isOk() }
                }.andReturn()
                .response

        assertThat(response.contentAsString).contains("\"scheme\":\"http\"").contains("\"secure\":false")
    }

    @Test
    @DisplayName("신뢰 프록시 경유 Prometheus 요청에 내부 IP XFF가 와도 X-Forwarded-For가 보존되어 401로 차단된다")
    fun `proxied prometheus request with internal xff remains blocked`() {
        mvc
            .get("/actuator/prometheus") {
                with { req ->
                    req.remoteAddr = "172.18.0.2"
                    req
                }
                header("X-Forwarded-Proto", "https")
                header("X-Forwarded-Port", "443")
                header("X-Forwarded-For", "127.0.0.1")
            }.andExpect {
                status { isUnauthorized() }
            }
    }
}

@ActiveProfiles("prod")
@Import(SplitHostCrossOriginCorsContractWebMvcTest.SplitHostCorsBean::class)
@DisplayName("분리 호스트(cross-origin) 구성에서는 CORS와 Vary: Origin 헤더를 유지한다")
class SplitHostCrossOriginCorsContractWebMvcTest : SameOriginCorsContractWebMvcTestSupport() {
    @TestConfiguration
    class SplitHostCorsBean {
        @Bean
        fun apiCorsPolicy(environment: Environment): ApiCorsPolicy =
            ApiCorsPolicy(
                environment = environment,
                siteFrontUrl = "https://blog.aquilaxk.site",
                siteBackUrl = "https://api.blog.aquilaxk.site",
            )
    }

    @Test
    @DisplayName("허용된 교차 출처 front Origin 요청에는 ACAO·ACAC·Vary: Origin을 정상 발급한다")
    fun `split host cross origin request still emits cors and vary headers`() {
        val response =
            mvc
                .get("/post/api/v1/posts/feed") {
                    with { req ->
                        req.scheme = "http"
                        req.isSecure = false
                        req.serverName = "api.blog.aquilaxk.site"
                        req.serverPort = 80
                        req.remoteAddr = "172.18.0.2"
                        req
                    }
                    header("X-Forwarded-Proto", "https")
                    header("X-Forwarded-Port", "443")
                    header(HttpHeaders.ORIGIN, "https://blog.aquilaxk.site")
                }.andExpect {
                    status { isOk() }
                }.andReturn()
                .response

        assertThat(response.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN)).isEqualTo("https://blog.aquilaxk.site")
        assertThat(response.getHeader(HttpHeaders.ACCESS_CONTROL_ALLOW_CREDENTIALS)).isEqualTo("true")
        assertThat(response.getHeaders(HttpHeaders.VARY)).contains(HttpHeaders.ORIGIN)
    }
}
