package com.back.global.web.config

import com.back.global.web.application.ClientIpResolver
import jakarta.servlet.DispatcherType
import jakarta.servlet.http.HttpServlet
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.ObjectProvider
import org.springframework.beans.factory.support.StaticListableBeanFactory
import org.springframework.mock.web.MockFilterChain
import org.springframework.mock.web.MockHttpServletRequest
import org.springframework.mock.web.MockHttpServletResponse

@DisplayName("TrustedProxyForwardedProtoFilter 테스트")
class TrustedProxyForwardedProtoFilterTest {
    private val filter = createFilter()

    @Test
    @DisplayName("신뢰 프록시의 X-Forwarded-Proto와 X-Forwarded-Port를 복원하되 remoteAddr과 XFF 헤더는 보존한다")
    fun `restores scheme and port from trusted proxy without mutating remoteAddr or xff`() {
        val request = MockHttpServletRequest("GET", "/post/api/v1/posts/feed")
        request.scheme = "http"
        request.isSecure = false
        request.serverName = "blog.aquilaxk.site"
        request.serverPort = 80
        request.remoteAddr = "172.18.0.2"
        request.addHeader("X-Forwarded-Proto", "https")
        request.addHeader("X-Forwarded-Port", "443")
        request.addHeader("X-Forwarded-For", "203.0.113.10")
        request.addHeader("CF-Connecting-IP", "198.51.100.20")

        var observed: HttpServletRequest? = null
        filter.doFilter(request, MockHttpServletResponse(), capturingChain { observed = it })

        val downstream = requireNotNull(observed)
        assertThat(downstream.scheme).isEqualTo("https")
        assertThat(downstream.isSecure).isTrue()
        assertThat(downstream.serverName).isEqualTo("blog.aquilaxk.site")
        assertThat(downstream.serverPort).isEqualTo(443)
        assertThat(downstream.requestURL.toString()).isEqualTo("https://blog.aquilaxk.site/post/api/v1/posts/feed")
        assertThat(downstream.remoteAddr).isEqualTo("172.18.0.2")
        assertThat(downstream.getHeader("X-Forwarded-For")).isEqualTo("203.0.113.10")
        assertThat(downstream.getHeader("CF-Connecting-IP")).isEqualTo("198.51.100.20")
    }

    @Test
    @DisplayName("비신뢰 외부 remoteAddr에서는 X-Forwarded-Proto와 X-Forwarded-Port 스푸핑을 무시한다")
    fun `ignores forwarded proto and port from untrusted peer`() {
        val request = MockHttpServletRequest("GET", "/post/api/v1/posts/feed")
        request.scheme = "http"
        request.isSecure = false
        request.serverName = "blog.aquilaxk.site"
        request.serverPort = 8080
        request.remoteAddr = "203.0.113.99"
        request.addHeader("X-Forwarded-Proto", "https")
        request.addHeader("X-Forwarded-Port", "443")

        var observed: HttpServletRequest? = null
        filter.doFilter(request, MockHttpServletResponse(), capturingChain { observed = it })

        val downstream = requireNotNull(observed)
        assertThat(downstream).isSameAs(request)
        assertThat(downstream.scheme).isEqualTo("http")
        assertThat(downstream.isSecure).isFalse()
        assertThat(downstream.serverPort).isEqualTo(8080)
    }

    @Test
    @DisplayName("다중 홉 X-Forwarded-Proto에 http가 섞여 있으면 Fail-Closed로 https 승격을 거부하고 외곽 443 포트를 결합하지 않는다")
    fun `mixed multi hop forwarded proto does not upgrade to https`() {
        val request = MockHttpServletRequest("GET", "/post/api/v1/posts/feed")
        request.serverName = "blog.aquilaxk.site"
        request.serverPort = 8080
        request.remoteAddr = "172.18.0.2"
        request.addHeader("X-Forwarded-Proto", "http, https")
        request.addHeader("X-Forwarded-Port", "443")

        var observed: HttpServletRequest? = null
        filter.doFilter(request, MockHttpServletResponse(), capturingChain { observed = it })

        val downstream = requireNotNull(observed)
        assertThat(downstream.scheme).isEqualTo("http")
        assertThat(downstream.isSecure).isFalse()
        assertThat(downstream.serverPort).isEqualTo(80)
        assertThat(downstream.requestURL.toString()).isEqualTo("http://blog.aquilaxk.site/post/api/v1/posts/feed")
    }

    @Test
    @DisplayName("복수 X-Forwarded-Proto 헤더 중 하나라도 http면 https로 승격하지 않는다")
    fun `multiple forwarded proto headers with http fail closed`() {
        val request = MockHttpServletRequest("GET", "/post/api/v1/posts/feed")
        request.serverName = "blog.aquilaxk.site"
        request.serverPort = 8080
        request.remoteAddr = "172.18.0.2"
        request.addHeader("X-Forwarded-Proto", "https")
        request.addHeader("X-Forwarded-Proto", "http")

        var observed: HttpServletRequest? = null
        filter.doFilter(request, MockHttpServletResponse(), capturingChain { observed = it })

        val downstream = requireNotNull(observed)
        assertThat(downstream.scheme).isEqualTo("http")
        assertThat(downstream.isSecure).isFalse()
        assertThat(downstream.serverPort).isEqualTo(80)
    }

    @Test
    @DisplayName("비정상·상한 초과 X-Forwarded-Proto 입력은 무시하고 원본 요청을 유지한다")
    fun `malformed or oversized forwarded proto headers are ignored`() {
        val maliciousHeaders =
            listOf(
                "javascript",
                "https, ",
                " ",
                "\u0000https",
                "https\u0000",
                "\u000bhttps",
                "https\r\n",
                "https," + "https,".repeat(10) + "https",
                "https" + " ".repeat(140),
            )

        for (malicious in maliciousHeaders) {
            val request = MockHttpServletRequest("GET", "/post/api/v1/posts/feed")
            request.scheme = "http"
            request.isSecure = false
            request.serverName = "blog.aquilaxk.site"
            request.serverPort = 8080
            request.remoteAddr = "172.18.0.2"
            request.addHeader("X-Forwarded-Proto", malicious)

            var observed: HttpServletRequest? = null
            filter.doFilter(request, MockHttpServletResponse(), capturingChain { observed = it })

            val downstream = requireNotNull(observed)
            assertThat(downstream).isSameAs(request)
            assertThat(downstream.scheme).isEqualTo("http")
            assertThat(downstream.isSecure).isFalse()
        }
    }

    @Test
    @DisplayName("유효한 커스텀 X-Forwarded-Port는 반영하고 비정상 포트는 스킴 기본 포트로 폴백한다")
    fun `valid custom port is applied and invalid ports fall back to scheme default`() {
        val customPortRequest = MockHttpServletRequest("GET", "/post/api/v1/posts/feed")
        customPortRequest.serverName = "blog.aquilaxk.site"
        customPortRequest.remoteAddr = "172.18.0.2"
        customPortRequest.addHeader("X-Forwarded-Proto", "https")
        customPortRequest.addHeader("X-Forwarded-Port", "8443")

        var observedCustom: HttpServletRequest? = null
        filter.doFilter(customPortRequest, MockHttpServletResponse(), capturingChain { observedCustom = it })

        val customDownstream = requireNotNull(observedCustom)
        assertThat(customDownstream.serverPort).isEqualTo(8443)
        assertThat(customDownstream.requestURL.toString())
            .isEqualTo("https://blog.aquilaxk.site:8443/post/api/v1/posts/feed")

        val customHttpPortRequest = MockHttpServletRequest("GET", "/post/api/v1/posts/feed")
        customHttpPortRequest.serverName = "blog.aquilaxk.site"
        customHttpPortRequest.remoteAddr = "172.18.0.2"
        customHttpPortRequest.addHeader("X-Forwarded-Proto", "http")
        customHttpPortRequest.addHeader("X-Forwarded-Port", "8080")

        var observedHttpCustom: HttpServletRequest? = null
        filter.doFilter(customHttpPortRequest, MockHttpServletResponse(), capturingChain { observedHttpCustom = it })

        val httpCustomDownstream = requireNotNull(observedHttpCustom)
        assertThat(httpCustomDownstream.scheme).isEqualTo("http")
        assertThat(httpCustomDownstream.isSecure).isFalse()
        assertThat(httpCustomDownstream.serverPort).isEqualTo(8080)
        assertThat(httpCustomDownstream.requestURL.toString())
            .isEqualTo("http://blog.aquilaxk.site:8080/post/api/v1/posts/feed")

        for (invalidPort in listOf("0", "65536", "-1", "443, 80", "abc", "+443", "\u0000443", "443\u000b", "443\r\n")) {
            val invalidPortRequest = MockHttpServletRequest("GET", "/post/api/v1/posts/feed")
            invalidPortRequest.serverName = "blog.aquilaxk.site"
            invalidPortRequest.remoteAddr = "172.18.0.2"
            invalidPortRequest.addHeader("X-Forwarded-Proto", "https")
            invalidPortRequest.addHeader("X-Forwarded-Port", invalidPort)

            var observedInvalid: HttpServletRequest? = null
            filter.doFilter(invalidPortRequest, MockHttpServletResponse(), capturingChain { observedInvalid = it })

            assertThat(requireNotNull(observedInvalid).serverPort).isEqualTo(443)
        }
    }

    @Test
    @DisplayName("ASYNC 디스패치와 비괄호 IPv6 호스트에서도 스킴·포트·requestURL을 일관되게 복원한다")
    fun `async dispatch and unbracketed ipv6 serverName restore requestURL safely`() {
        val asyncRequest =
            MockHttpServletRequest("GET", "/post/api/v1/posts/feed").apply {
                dispatcherType = DispatcherType.ASYNC
                scheme = "http"
                isSecure = false
                serverName = "2001:db8::1"
                serverPort = 80
                remoteAddr = "172.18.0.2"
                addHeader("X-Forwarded-Proto", "https")
                addHeader("X-Forwarded-Port", "8443")
            }

        var observedAsync: HttpServletRequest? = null
        filter.doFilter(asyncRequest, MockHttpServletResponse(), capturingChain { observedAsync = it })

        val asyncDownstream = requireNotNull(observedAsync)
        assertThat(asyncDownstream.scheme).isEqualTo("https")
        assertThat(asyncDownstream.isSecure).isTrue()
        assertThat(asyncDownstream.serverPort).isEqualTo(8443)
        assertThat(asyncDownstream.requestURL.toString())
            .isEqualTo("https://[2001:db8::1]:8443/post/api/v1/posts/feed")

        val bracketedIpv6Request =
            MockHttpServletRequest("GET", "/post/api/v1/posts/feed").apply {
                serverName = "[2001:db8::1]"
                remoteAddr = "172.18.0.2"
                addHeader("X-Forwarded-Proto", "https")
                addHeader("X-Forwarded-Port", "443")
            }

        var observedBracketed: HttpServletRequest? = null
        filter.doFilter(bracketedIpv6Request, MockHttpServletResponse(), capturingChain { observedBracketed = it })

        assertThat(requireNotNull(observedBracketed).requestURL.toString())
            .isEqualTo("https://[2001:db8::1]/post/api/v1/posts/feed")
    }

    private fun createFilter(): TrustedProxyForwardedProtoFilter {
        val beanFactory = StaticListableBeanFactory(mapOf("clientIpResolver" to ClientIpResolver()))
        val provider: ObjectProvider<ClientIpResolver> = beanFactory.getBeanProvider(ClientIpResolver::class.java)
        return TrustedProxyForwardedProtoFilter(provider)
    }

    private fun capturingChain(onCapture: (HttpServletRequest) -> Unit): MockFilterChain =
        MockFilterChain(
            object : HttpServlet() {
                override fun service(
                    req: HttpServletRequest,
                    resp: HttpServletResponse,
                ) {
                    onCapture(req)
                }
            },
        )
}
