package com.back.global.security.config

import com.back.global.cache.application.port.output.RedisKeyValuePort
import com.back.global.web.ErrorResponseWriterTestSupport
import com.back.global.web.application.ClientIpResolver
import io.micrometer.core.instrument.MeterRegistry
import io.micrometer.core.instrument.simple.SimpleMeterRegistry
import jakarta.servlet.http.HttpServlet
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.mockito.Mockito.spy
import org.mockito.Mockito.times
import org.mockito.Mockito.verify
import org.springframework.beans.factory.NoSuchBeanDefinitionException
import org.springframework.beans.factory.ObjectProvider
import org.springframework.mock.env.MockEnvironment
import org.springframework.mock.web.MockFilterChain
import org.springframework.mock.web.MockHttpServletRequest
import org.springframework.mock.web.MockHttpServletResponse
import java.time.Duration
import java.util.concurrent.ConcurrentHashMap

@DisplayName("ApiRateLimitBackstopFilter 테스트")
class ApiRateLimitBackstopFilterTest {
    @Test
    @DisplayName("기본 설정은 public read 기본 한도를 적용한다")
    fun `default configuration applies public read limit`() {
        val redis = InMemoryRedisKeyValuePort()
        val filter =
            ApiRateLimitBackstopFilter(
                redisKeyValuePortProvider = objectProvider(redis, RedisKeyValuePort::class.java),
                clientIpResolverProvider = objectProvider(ClientIpResolver(), ClientIpResolver::class.java),
                meterRegistryProvider = objectProvider(SimpleMeterRegistry(), MeterRegistry::class.java),
                errorResponseWriter = ErrorResponseWriterTestSupport.createWriter(),
                environment = MockEnvironment().apply { setActiveProfiles("test") },
                publicApiRequestMatcher = TestPublicApiRequestMatchers.defaultMatcher(),
            )

        repeat(120) {
            assertThat(runFilter(filter, "GET", "/post/api/v1/posts/feed").status).isEqualTo(HttpServletResponse.SC_OK)
        }

        assertThat(runFilter(filter, "GET", "/post/api/v1/posts/feed").status).isEqualTo(429)
    }

    @Test
    @DisplayName("public read API가 분당 제한을 넘으면 429와 Retry-After를 반환한다")
    fun `public read api is rate limited by client ip`() {
        val redis = InMemoryRedisKeyValuePort()
        val meterRegistry = SimpleMeterRegistry()
        val filter = createFilter(redis = redis, meterRegistry = meterRegistry, publicReadLimitPerMinute = 2)

        assertThat(runFilter(filter, "GET", "/post/api/v1/posts/feed").status).isEqualTo(HttpServletResponse.SC_OK)
        assertThat(runFilter(filter, "GET", "/post/api/v1/posts/feed").status).isEqualTo(HttpServletResponse.SC_OK)

        val limited = runFilter(filter, "GET", "/post/api/v1/posts/feed")

        assertThat(limited.status).isEqualTo(429)
        assertThat(limited.getHeader("Retry-After")).isEqualTo("60")
        assertThat(limited.contentAsString).contains("\"resultCode\":\"429-10\"")
        assertThat(limited.contentAsString).doesNotContain("\"bucket\"")
        assertThat(limited.contentType).startsWith("application/json")
        assertThat(redis.expiredKeys()).anyMatch { it.contains("public-read") && it.contains("203.0.113.10") }
        assertThat(
            meterRegistry
                .find("api_rate_limit_rejected_total")
                .tag("bucket", "public-read")
                .counter()
                ?.count(),
        ).isEqualTo(1.0)
    }

    @Test
    @DisplayName("클라우드 바이너리 스트림 GET HEAD는 stream-read 전용 bucket으로 분리 제한한다")
    fun `cloud binary stream get and head use stream read bucket`() {
        val redis = InMemoryRedisKeyValuePort()
        val filter = createFilter(redis = redis, publicReadLimitPerMinute = 2, privateReadLimitPerMinute = 2, streamReadLimitPerMinute = 5)

        val streamPaths =
            listOf(
                "/system/api/v1/public/cloud/files/12/playback",
                "/system/api/v1/public/cloud/files/12/share",
                "/system/api/v1/adm/cloud/files/12/content",
                "/system/api/v1/adm/cloud/files/12/thumbnail",
            )
        streamPaths.forEach { path ->
            assertThat(runFilter(filter, "GET", path).status).isEqualTo(HttpServletResponse.SC_OK)
        }
        assertThat(runFilter(filter, "HEAD", "/system/api/v1/public/cloud/files/12/playback").status)
            .isEqualTo(HttpServletResponse.SC_OK)

        val limited = runFilter(filter, "GET", "/system/api/v1/adm/cloud/files/12/content")
        assertThat(limited.status).isEqualTo(429)
        assertThat(limited.contentAsString)
            .contains("\"resultCode\":\"429-10\"")
            .doesNotContain("\"bucket\"")
        assertThat(redis.expiredKeys()).anyMatch { it.contains("stream-read") }

        assertThatThrownBy {
            createFilter(redis = redis, streamReadLimitPerMinute = 0)
        }.isInstanceOf(IllegalArgumentException::class.java)
            .hasMessageContaining("streamReadLimitPerMinute")
    }

    @Test
    @DisplayName("비활성화, actuator, OPTIONS 요청은 rate limit을 건너뛴다")
    fun `disabled actuator and options requests bypass filter`() {
        val disabled = createFilter(redis = InMemoryRedisKeyValuePort(), enabled = false, publicReadLimitPerMinute = 1)
        val enabled = createFilter(redis = InMemoryRedisKeyValuePort(), publicReadLimitPerMinute = 1)

        assertThat(runFilter(disabled, "GET", "/post/api/v1/posts/feed").status).isEqualTo(HttpServletResponse.SC_OK)
        assertThat(runFilter(enabled, "GET", "/actuator/health/readiness").status).isEqualTo(HttpServletResponse.SC_OK)
        assertThat(runFilter(enabled, "GET", "/health").status).isEqualTo(HttpServletResponse.SC_OK)
        assertThat(runFilter(enabled, "OPTIONS", "/post/api/v1/posts/feed").status).isEqualTo(HttpServletResponse.SC_OK)
    }

    @Test
    @DisplayName("rate limit 한도값은 0 이하로 설정할 수 없다")
    fun `rate limit thresholds must be positive`() {
        assertThatThrownBy {
            createFilter(redis = InMemoryRedisKeyValuePort(), publicReadLimitPerMinute = 0)
        }.isInstanceOf(IllegalArgumentException::class.java)
            .hasMessageContaining("publicReadLimitPerMinute must be > 0")
    }

    @Test
    @DisplayName("administrator email authentication requests use the auth bucket")
    fun `administrator email authentication requests use auth bucket`() {
        val redis = InMemoryRedisKeyValuePort()
        val filter = createFilter(redis = redis, authLimitPerMinute = 1)

        assertThat(runFilter(filter, "POST", "/member/api/v1/auth/admin-email/request").status)
            .isEqualTo(HttpServletResponse.SC_OK)

        val limited = runFilter(filter, "POST", "/member/api/v1/auth/admin-email/verify")

        assertThat(limited.status).isEqualTo(429)
        assertThat(limited.contentAsString)
            .contains("\"resultCode\":\"429-10\"")
            .doesNotContain("\"bucket\"")
    }

    @Test
    @DisplayName("mutating API는 mutation bucket으로 제한한다")
    fun `mutating api uses mutation bucket`() {
        val redis = InMemoryRedisKeyValuePort()
        val filter = createFilter(redis = redis, mutationLimitPerMinute = 1)

        assertThat(runFilter(filter, "POST", "/post/api/v1/posts/1/hit").status).isEqualTo(HttpServletResponse.SC_OK)

        val limited = runFilter(filter, "DELETE", "/post/api/v1/posts/1")

        assertThat(limited.status).isEqualTo(429)
        assertThat(limited.contentAsString)
            .contains("\"resultCode\":\"429-10\"")
            .doesNotContain("\"bucket\"")
        assertThat(redis.expiredKeys()).anyMatch { it.contains("mutation") }
    }

    @Test
    @DisplayName("context path가 있으면 제거한 API path로 bucket을 계산한다")
    fun `context path is removed before bucket matching`() {
        val filter = createFilter(redis = InMemoryRedisKeyValuePort(), publicReadLimitPerMinute = 1)

        assertThat(
            runFilter(
                filter,
                "GET",
                "/ctx/post/api/v1/posts/feed",
                contextPath = "/ctx",
            ).status,
        ).isEqualTo(HttpServletResponse.SC_OK)

        val limited = runFilter(filter, "GET", "/ctx/post/api/v1/posts/feed", contextPath = "/ctx")

        assertThat(limited.status).isEqualTo(429)
    }

    @Test
    @DisplayName("Redis가 unavailable이면 non-prod에서는 fail-open으로 통과한다")
    fun `non prod with unavailable redis fails open`() {
        val filter =
            createFilter(
                redis = InMemoryRedisKeyValuePort(available = false),
                requireRedisInProd = false,
                publicReadLimitPerMinute = 1,
            )

        assertThat(runFilter(filter, "GET", "/post/api/v1/posts/feed").status).isEqualTo(HttpServletResponse.SC_OK)
        assertThat(runFilter(filter, "GET", "/post/api/v1/posts/feed").status).isEqualTo(HttpServletResponse.SC_OK)
    }

    @Test
    @DisplayName("Redis increment가 null이면 non-prod에서는 fail-open으로 통과한다")
    fun `non prod with null redis increment fails open`() {
        val filter =
            createFilter(
                redis = InMemoryRedisKeyValuePort(incrementAvailable = false),
                requireRedisInProd = false,
                publicReadLimitPerMinute = 1,
            )

        assertThat(runFilter(filter, "GET", "/post/api/v1/posts/feed").status).isEqualTo(HttpServletResponse.SC_OK)
        assertThat(runFilter(filter, "GET", "/post/api/v1/posts/feed").status).isEqualTo(HttpServletResponse.SC_OK)
    }

    @Test
    @DisplayName("Redis TTL 설정 실패는 non-prod에서 fail-open하고 카운터를 제거한다")
    fun `non prod with redis ttl failure fails open and deletes counter`() {
        val redis = InMemoryRedisKeyValuePort(expireAvailable = false)
        val filter =
            createFilter(
                redis = redis,
                requireRedisInProd = false,
                publicReadLimitPerMinute = 1,
            )

        assertThat(runFilter(filter, "GET", "/post/api/v1/posts/feed").status).isEqualTo(HttpServletResponse.SC_OK)
        assertThat(redis.keys("security:api-rate-limit:")).isEmpty()
    }

    @Test
    @DisplayName("Redis bean이 없으면 non-prod에서는 fail-open으로 통과한다")
    fun `non prod without redis bean fails open`() {
        val filter =
            createFilter(
                redis = null,
                requireRedisInProd = false,
                publicReadLimitPerMinute = 1,
            )

        assertThat(runFilter(filter, "GET", "/post/api/v1/posts/feed").status).isEqualTo(HttpServletResponse.SC_OK)
        assertThat(runFilter(filter, "GET", "/post/api/v1/posts/feed").status).isEqualTo(HttpServletResponse.SC_OK)
    }

    @Test
    @DisplayName("prod에서 Redis bean이 없고 필수이면 fail-closed로 503을 반환한다")
    fun `prod without redis bean fails closed`() {
        val filter =
            createFilter(
                redis = null,
                requireRedisInProd = true,
                prodRuntime = true,
            )

        val response = runFilter(filter, "GET", "/post/api/v1/posts/feed")

        assertThat(response.status).isEqualTo(HttpServletResponse.SC_SERVICE_UNAVAILABLE)
        assertThat(response.contentAsString).contains("\"resultCode\":\"503-4\"")
    }

    @Test
    @DisplayName("Redis increment가 null이고 prod이면 fail-closed로 503을 반환한다")
    fun `prod with null redis increment fails closed`() {
        val filter =
            createFilter(
                redis = InMemoryRedisKeyValuePort(incrementAvailable = false),
                requireRedisInProd = true,
                prodRuntime = true,
            )

        val response = runFilter(filter, "GET", "/post/api/v1/posts/feed")

        assertThat(response.status).isEqualTo(HttpServletResponse.SC_SERVICE_UNAVAILABLE)
        assertThat(response.contentAsString).contains("\"resultCode\":\"503-4\"")
    }

    @Test
    @DisplayName("Redis TTL 설정 실패는 prod에서 fail-closed로 503을 반환한다")
    fun `prod with redis ttl failure fails closed`() {
        val filter =
            createFilter(
                redis = InMemoryRedisKeyValuePort(expireAvailable = false),
                requireRedisInProd = true,
                prodRuntime = true,
            )

        val response = runFilter(filter, "GET", "/post/api/v1/posts/feed")

        assertThat(response.status).isEqualTo(HttpServletResponse.SC_SERVICE_UNAVAILABLE)
        assertThat(response.contentAsString).contains("\"resultCode\":\"503-4\"")
    }

    @Test
    @DisplayName("Redis가 필수인데 없으면 fail-closed로 503을 반환한다")
    fun `required redis unavailable fails closed`() {
        val filter =
            createFilter(
                redis = InMemoryRedisKeyValuePort(available = false),
                requireRedisInProd = true,
                prodRuntime = true,
            )

        val response = runFilter(filter, "POST", "/post/api/v1/posts/1/hit")

        assertThat(response.status).isEqualTo(HttpServletResponse.SC_SERVICE_UNAVAILABLE)
        assertThat(response.contentAsString).contains("\"resultCode\":\"503-4\"")
    }

    @Test
    @DisplayName("clientIpResolver와 meterRegistry provider가 비어도 요청은 처리된다")
    fun `empty optional providers fall back without metrics`() {
        val redis = InMemoryRedisKeyValuePort()
        val filter =
            createFilter(
                redis = redis,
                clientIpResolver = null,
                meterRegistry = null,
                publicReadLimitPerMinute = 1,
            )

        assertThat(runFilter(filter, "GET", "/post/api/v1/posts/feed").status).isEqualTo(HttpServletResponse.SC_OK)

        val limited = runFilter(filter, "GET", "/post/api/v1/posts/feed")

        assertThat(limited.status).isEqualTo(429)
        assertThat(redis.expiredKeys()).anyMatch { it.contains("public-read") }
    }

    @Test
    @DisplayName("한도 값이 0 이하면 필터 생성이 실패한다")
    fun `non positive rate limits fail filter construction`() {
        assertThatThrownBy {
            createFilter(redis = InMemoryRedisKeyValuePort(), publicReadLimitPerMinute = 0)
        }.isInstanceOf(IllegalArgumentException::class.java)
            .hasMessageContaining("publicReadLimitPerMinute")

        assertThatThrownBy {
            createFilter(redis = InMemoryRedisKeyValuePort(), mutationLimitPerMinute = 0)
        }.isInstanceOf(IllegalArgumentException::class.java)
            .hasMessageContaining("mutationLimitPerMinute")

        assertThatThrownBy {
            createFilter(redis = InMemoryRedisKeyValuePort(), authLimitPerMinute = 0)
        }.isInstanceOf(IllegalArgumentException::class.java)
            .hasMessageContaining("authLimitPerMinute")
    }

    @Test
    @DisplayName("context-path가 있어도 rate-limit path 판정이 동작한다")
    fun `context path is stripped before rate limit matching`() {
        val redis = InMemoryRedisKeyValuePort()
        val filter = createFilter(redis = redis, publicReadLimitPerMinute = 1)

        assertThat(
            runFilter(
                filter,
                "GET",
                "/blog/post/api/v1/posts/feed",
                contextPath = "/blog",
            ).status,
        ).isEqualTo(HttpServletResponse.SC_OK)
        assertThat(
            runFilter(
                filter,
                "GET",
                "/blog/post/api/v1/posts/feed",
                contextPath = "/blog",
            ).status,
        ).isEqualTo(429)
    }

    @Test
    @DisplayName("ClientIpResolver가 없으면 기본 resolver로 rate-limit한다")
    fun `missing client ip resolver falls back to default resolver`() {
        val redis = InMemoryRedisKeyValuePort()
        val filter =
            createFilter(
                redis = redis,
                clientIpResolver = null,
                publicReadLimitPerMinute = 1,
            )

        assertThat(runFilter(filter, "GET", "/post/api/v1/posts/feed").status).isEqualTo(HttpServletResponse.SC_OK)
        assertThat(runFilter(filter, "GET", "/post/api/v1/posts/feed").status).isEqualTo(429)
    }

    @Test
    @DisplayName("퍼센트 인코딩, 중복 슬래시, 경로 파라미터가 포함된 경로도 정규화되어 동일한 rate limit bucket을 적용받는다")
    fun `encoded and duplicate slash paths are normalized before rate limit matching`() {
        val redis = InMemoryRedisKeyValuePort()
        val filter = createFilter(redis = redis, authLimitPerMinute = 1, mutationLimitPerMinute = 1)

        assertThat(runFilter(filter, "POST", "/member/%61pi/v1/auth/admin-email/request").status)
            .isEqualTo(HttpServletResponse.SC_OK)
        assertThat(runFilter(filter, "POST", "//member//api/v1/auth/admin-email/verify;jsessionid=abc").status)
            .isEqualTo(429)

        assertThat(runFilter(filter, "POST", "/post/%61pi/v1/posts/1/hit").status)
            .isEqualTo(HttpServletResponse.SC_OK)
        assertThat(runFilter(filter, "POST", "//post//api/v1/posts/1/hit;foo=bar").status)
            .isEqualTo(429)
    }

    @Test
    @DisplayName("동일한 IPv6 /64 대역 내 서로 다른 인터페이스 주소는 동일한 rate limit bucket을 공유한다")
    fun `ipv6 addresses within same 64 prefix share rate limit bucket`() {
        val redis = InMemoryRedisKeyValuePort()
        val filter = createFilter(redis = redis, publicReadLimitPerMinute = 1)

        val firstRequest =
            MockHttpServletRequest("GET", "/post/api/v1/posts/feed").apply {
                remoteAddr = "172.19.0.2"
                addHeader("CF-Connecting-IP", "2001:db8:1:2::1")
            }
        val firstResponse = MockHttpServletResponse()
        filter.doFilter(firstRequest, firstResponse, MockFilterChain())
        assertThat(firstResponse.status).isEqualTo(HttpServletResponse.SC_OK)

        val secondRequest =
            MockHttpServletRequest("GET", "/post/api/v1/posts/feed").apply {
                remoteAddr = "172.19.0.2"
                addHeader("CF-Connecting-IP", "2001:db8:1:2:aaaa:bbbb:cccc:dddd")
            }
        val secondResponse = MockHttpServletResponse()
        filter.doFilter(secondRequest, secondResponse, MockFilterChain())
        assertThat(secondResponse.status).isEqualTo(429)
    }

    @Test
    fun `private and admin read requests use dedicated private-read bucket independent of public-read`() {
        val redis = InMemoryRedisKeyValuePort()
        val filter = createFilter(redis = redis, publicReadLimitPerMinute = 5, privateReadLimitPerMinute = 2)

        assertThat(runFilter(filter, "GET", "/post/api/v1/adm/posts").status).isEqualTo(HttpServletResponse.SC_OK)
        assertThat(runFilter(filter, "HEAD", "/member/api/v1/auth/me").status).isEqualTo(HttpServletResponse.SC_OK)
        assertThat(runFilter(filter, "GET", "/post/api/v1/adm/posts").status).isEqualTo(429)
        assertThat(runFilter(filter, "GET", "/post/api/v1/posts/feed").status).isEqualTo(HttpServletResponse.SC_OK)
    }

    @Test
    @DisplayName("shouldNotFilter에서 판정한 bucket을 재사용해 doFilterInternal에서 중복 경로 매칭을 실행하지 않는다")
    fun `shouldNotFilter caches resolved bucket so publicApiRequestMatcher runs once per request`() {
        val redis = InMemoryRedisKeyValuePort()
        val matcherSpy = spy(TestPublicApiRequestMatchers.defaultMatcher())
        val filter =
            ApiRateLimitBackstopFilter(
                redisKeyValuePortProvider = objectProvider(redis, RedisKeyValuePort::class.java),
                clientIpResolverProvider = objectProvider(ClientIpResolver(), ClientIpResolver::class.java),
                meterRegistryProvider = objectProvider(SimpleMeterRegistry(), MeterRegistry::class.java),
                errorResponseWriter = ErrorResponseWriterTestSupport.createWriter(),
                environment = MockEnvironment().apply { setActiveProfiles("test") },
                publicApiRequestMatcher = matcherSpy,
            )

        val request =
            MockHttpServletRequest("GET", "/post/api/v1/posts/feed").apply {
                remoteAddr = "172.19.0.2"
                addHeader("CF-Connecting-IP", "203.0.113.10")
            }
        val response = MockHttpServletResponse()
        filter.doFilter(request, response, MockFilterChain())

        assertThat(response.status).isEqualTo(HttpServletResponse.SC_OK)
        verify(matcherSpy, times(1)).isPublicReadSafe("GET", "/post/api/v1/posts/feed")

        val uncachedRequest = MockHttpServletRequest("GET", "/post/api/v1/posts/feed")
        assertThat(filter.resolveRequestBucket(uncachedRequest).name).isEqualTo("public-read")
        assertThatThrownBy {
            filter.resolveRequestBucket(MockHttpServletRequest("OPTIONS", "/post/api/v1/posts/feed"))
        }.isInstanceOf(IllegalStateException::class.java)
    }

    @Test
    @DisplayName("신뢰 프록시와 유효한 내부 엣지 토큰이 일치하면 public-read와 분리된 internal-public-read 버킷을 적용한다")
    fun `valid internal edge token from trusted peer isolates internal-public-read bucket`() {
        val redis = InMemoryRedisKeyValuePort()
        val meterRegistry = SimpleMeterRegistry()
        val filter =
            createInternalTokenFilter(
                redis = redis,
                meterRegistry = meterRegistry,
                publicReadLimitPerMinute = 2,
                internalPublicReadLimitPerMinute = 4,
                internalEdgeToken = "edge-secret-token-value",
            )

        // 내부 ISR/SSR 호출(동일 프록시 fallback IP 172.19.0.5)은 4회까지 internal-public-read 버킷에서 허용된다.
        repeat(4) {
            val req =
                MockHttpServletRequest("GET", "/post/api/v1/posts/series").apply {
                    remoteAddr = "172.19.0.5"
                }
            req.addHeader(
                ApiRateLimitBackstopFilter.INTERNAL_EDGE_RATE_LIMIT_TOKEN_HEADER,
                "edge-secret-token-value",
            )
            val res = MockHttpServletResponse()
            filter.doFilter(req, res, MockFilterChain())
            assertThat(res.status).isEqualTo(HttpServletResponse.SC_OK)
        }

        // 5번째 내부 호출은 internal-public-read 한도(4)로 차단된다.
        val overLimitInternalReq =
            MockHttpServletRequest("GET", "/post/api/v1/posts/series").apply {
                remoteAddr = "172.19.0.5"
                addHeader(
                    ApiRateLimitBackstopFilter.INTERNAL_EDGE_RATE_LIMIT_TOKEN_HEADER,
                    "edge-secret-token-value",
                )
            }
        val overLimitInternalRes = MockHttpServletResponse()
        filter.doFilter(overLimitInternalReq, overLimitInternalRes, MockFilterChain())
        assertThat(overLimitInternalRes.status).isEqualTo(429)

        // 같은 IP(172.19.0.5)의 일반 public-read 버킷은 전혀 소비되지 않아 2회 정상 통과한다.
        repeat(2) {
            val publicReq =
                MockHttpServletRequest("GET", "/post/api/v1/posts/feed").apply {
                    remoteAddr = "172.19.0.5"
                }
            val publicRes = MockHttpServletResponse()
            filter.doFilter(publicReq, publicRes, MockFilterChain())
            assertThat(publicRes.status).isEqualTo(HttpServletResponse.SC_OK)
        }
        assertThat(meterRegistry.find("api_rate_limit_internal_token_rejected_total").counter()).isNull()
    }

    @Test
    @DisplayName("위조된 내부 엣지 토큰이나 비신뢰 피어·서버 시크릿 미설정은 fail-closed로 public-read 버킷에 고정한다")
    fun `forged or untrusted internal edge token fails closed to strict bucket`() {
        val redis = InMemoryRedisKeyValuePort()
        val meterRegistry = SimpleMeterRegistry()
        val filter =
            createInternalTokenFilter(
                redis = redis,
                meterRegistry = meterRegistry,
                publicReadLimitPerMinute = 1,
                internalPublicReadLimitPerMinute = 50,
                internalEdgeToken = "edge-secret-token-value",
            )

        // 1) 잘못된 토큰: 거부 메트릭 증가 + 엄격한 public-read 한도(1) 적용
        val wrongTokenFirst =
            MockHttpServletRequest("GET", "/post/api/v1/posts/feed").apply {
                remoteAddr = "172.19.0.2"
                addHeader("CF-Connecting-IP", "203.0.113.50")
                addHeader(ApiRateLimitBackstopFilter.INTERNAL_EDGE_RATE_LIMIT_TOKEN_HEADER, "wrong-token")
            }
        val wrongTokenFirstRes = MockHttpServletResponse()
        filter.doFilter(wrongTokenFirst, wrongTokenFirstRes, MockFilterChain())
        assertThat(wrongTokenFirstRes.status).isEqualTo(HttpServletResponse.SC_OK)

        val wrongTokenSecond =
            MockHttpServletRequest("GET", "/post/api/v1/posts/feed").apply {
                remoteAddr = "172.19.0.2"
                addHeader("CF-Connecting-IP", "203.0.113.50")
                addHeader(ApiRateLimitBackstopFilter.INTERNAL_EDGE_RATE_LIMIT_TOKEN_HEADER, "wrong-token")
            }
        val wrongTokenSecondRes = MockHttpServletResponse()
        filter.doFilter(wrongTokenSecond, wrongTokenSecondRes, MockFilterChain())
        assertThat(wrongTokenSecondRes.status).isEqualTo(429)

        // 2) 토큰 값이 맞더라도 remoteAddr가 신뢰 프록시가 아니면 fail-closed
        val untrustedPeerReq =
            MockHttpServletRequest("GET", "/post/api/v1/posts/feed").apply {
                remoteAddr = "203.0.113.99"
                addHeader(
                    ApiRateLimitBackstopFilter.INTERNAL_EDGE_RATE_LIMIT_TOKEN_HEADER,
                    "edge-secret-token-value",
                )
            }
        assertThat(filter.resolveRequestBucket(untrustedPeerReq).name).isEqualTo("public-read")
        assertThat(meterRegistry.get("api_rate_limit_internal_token_rejected_total").counter().count()).isEqualTo(3.0)

        // 3) 서버 시크릿이 비어 있으면 어떤 토큰이 와도 fail-closed로 public-read
        val unconfiguredFilter =
            createInternalTokenFilter(
                redis = InMemoryRedisKeyValuePort(),
                meterRegistry = meterRegistry,
                publicReadLimitPerMinute = 1,
                internalPublicReadLimitPerMinute = 50,
                internalEdgeToken = "  ",
            )
        val unconfiguredReq =
            MockHttpServletRequest("GET", "/post/api/v1/posts/feed").apply {
                remoteAddr = "172.19.0.2"
                addHeader(ApiRateLimitBackstopFilter.INTERNAL_EDGE_RATE_LIMIT_TOKEN_HEADER, "any-token")
            }
        assertThat(unconfiguredFilter.resolveRequestBucket(unconfiguredReq).name).isEqualTo("public-read")
        assertThat(meterRegistry.get("api_rate_limit_internal_token_rejected_total").counter().count()).isEqualTo(4.0)

        // 4) 유효한 토큰이라도 auth/private-read/mutation 경로는 절대 internal-public-read로 승격하지 않는다
        val authReq =
            MockHttpServletRequest("POST", "/member/api/v1/auth/admin-email/request").apply {
                remoteAddr = "172.19.0.2"
                addHeader(
                    ApiRateLimitBackstopFilter.INTERNAL_EDGE_RATE_LIMIT_TOKEN_HEADER,
                    "edge-secret-token-value",
                )
            }
        assertThat(filter.resolveRequestBucket(authReq).name).isEqualTo("auth")

        val mutationReq =
            MockHttpServletRequest("POST", "/post/api/v1/posts/1/hit").apply {
                remoteAddr = "172.19.0.2"
                addHeader(
                    ApiRateLimitBackstopFilter.INTERNAL_EDGE_RATE_LIMIT_TOKEN_HEADER,
                    "edge-secret-token-value",
                )
            }
        assertThat(filter.resolveRequestBucket(mutationReq).name).isEqualTo("mutation")
    }

    private fun createInternalTokenFilter(
        redis: RedisKeyValuePort?,
        meterRegistry: SimpleMeterRegistry? = SimpleMeterRegistry(),
        publicReadLimitPerMinute: Int = 120,
        internalPublicReadLimitPerMinute: Int = 1200,
        internalEdgeToken: String = "",
    ) = ApiRateLimitBackstopFilter(
        redisKeyValuePortProvider = objectProvider(redis, RedisKeyValuePort::class.java),
        clientIpResolverProvider = objectProvider(ClientIpResolver(), ClientIpResolver::class.java),
        meterRegistryProvider = objectProvider(meterRegistry, MeterRegistry::class.java),
        errorResponseWriter = ErrorResponseWriterTestSupport.createWriter(),
        environment = MockEnvironment().apply { setActiveProfiles("test") },
        publicApiRequestMatcher = TestPublicApiRequestMatchers.defaultMatcher(),
        publicReadLimitPerMinute = publicReadLimitPerMinute,
        internalPublicReadLimitPerMinute = internalPublicReadLimitPerMinute,
        internalEdgeToken = internalEdgeToken,
    )

    private fun createFilter(
        redis: RedisKeyValuePort?,
        clientIpResolver: ClientIpResolver? = ClientIpResolver(),
        meterRegistry: SimpleMeterRegistry? = SimpleMeterRegistry(),
        enabled: Boolean = true,
        requireRedisInProd: Boolean = false,
        publicReadLimitPerMinute: Int = 120,
        privateReadLimitPerMinute: Int = 120,
        streamReadLimitPerMinute: Int = 600,
        mutationLimitPerMinute: Int = 60,
        authLimitPerMinute: Int = 20,
        prodRuntime: Boolean = false,
    ) = ApiRateLimitBackstopFilter(
        redisKeyValuePortProvider = objectProvider(redis, RedisKeyValuePort::class.java),
        clientIpResolverProvider = objectProvider(clientIpResolver, ClientIpResolver::class.java),
        meterRegistryProvider = objectProvider(meterRegistry, MeterRegistry::class.java),
        errorResponseWriter = ErrorResponseWriterTestSupport.createWriter(),
        environment =
            MockEnvironment().apply {
                setActiveProfiles(if (prodRuntime) "prod" else "test")
            },
        publicApiRequestMatcher = TestPublicApiRequestMatchers.defaultMatcher(),
        enabled = enabled,
        requireRedisInProd = requireRedisInProd,
        publicReadLimitPerMinute = publicReadLimitPerMinute,
        privateReadLimitPerMinute = privateReadLimitPerMinute,
        streamReadLimitPerMinute = streamReadLimitPerMinute,
        mutationLimitPerMinute = mutationLimitPerMinute,
        authLimitPerMinute = authLimitPerMinute,
    )

    private fun <T : Any> objectProvider(
        value: T?,
        type: Class<T>,
    ): ObjectProvider<T> =
        object : ObjectProvider<T> {
            override fun getObject(): T = value ?: throw NoSuchBeanDefinitionException(type)

            override fun getIfAvailable(): T? = value
        }

    private fun runFilter(
        filter: ApiRateLimitBackstopFilter,
        method: String,
        path: String,
        contextPath: String = "",
    ): MockHttpServletResponse {
        val request = MockHttpServletRequest(method, path)
        if (contextPath.isNotBlank()) {
            request.contextPath = contextPath
            request.requestURI = if (path.startsWith(contextPath)) path else contextPath + path
        }
        request.remoteAddr = "172.19.0.2"
        request.addHeader("CF-Connecting-IP", "203.0.113.10")
        val response = MockHttpServletResponse()
        val chain =
            MockFilterChain(
                object : HttpServlet() {
                    override fun service(
                        req: HttpServletRequest,
                        res: HttpServletResponse,
                    ) {
                        res.status = HttpServletResponse.SC_OK
                    }
                },
            )

        filter.doFilter(request, response, chain)
        return response
    }

    private class InMemoryRedisKeyValuePort(
        private val available: Boolean = true,
        private val incrementAvailable: Boolean = true,
        private val expireAvailable: Boolean = true,
    ) : RedisKeyValuePort {
        private val values = ConcurrentHashMap<String, String>()
        private val expirations = ConcurrentHashMap.newKeySet<String>()

        override fun isAvailable(): Boolean = available

        override fun get(key: String): String? = values[key]

        override fun getAndDelete(key: String): String? = values.remove(key)

        override fun set(
            key: String,
            value: String,
            ttl: Duration?,
        ) {
            values[key] = value
            if (ttl != null) expirations += key
        }

        override fun increment(key: String): Long? {
            if (!available || !incrementAvailable) return null
            return values.compute(key) { _, current -> ((current?.toLongOrNull() ?: 0L) + 1L).toString() }?.toLong()
        }

        override fun incrementAndExpire(
            key: String,
            ttl: Duration,
        ): Long? {
            if (!available || !incrementAvailable || !expireAvailable) return null
            val count = values.compute(key) { _, current -> ((current?.toLongOrNull() ?: 0L) + 1L).toString() }?.toLong()
            if (count != null) {
                expirations += key
            }
            return count
        }

        override fun expire(
            key: String,
            ttl: Duration,
        ): Boolean {
            if (!available || !expireAvailable) return false
            expirations += key
            return true
        }

        override fun delete(keys: Collection<String>): Long {
            val removed = keys.count { values.remove(it) != null }
            expirations.removeAll(keys.toSet())
            return removed.toLong()
        }

        override fun keys(pattern: String): Set<String> = values.keys.filter { it.startsWith(pattern.removeSuffix("*")) }.toSet()

        fun expiredKeys(): Set<String> = expirations.toSet()
    }
}
