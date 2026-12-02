package com.back.boundedContexts.post.config

import com.back.global.security.config.PublicApiRouteContributor
import com.back.global.security.config.PublicApiRouteSpec
import org.springframework.http.HttpMethod
import org.springframework.security.config.annotation.web.AuthorizeHttpRequestsDsl
import org.springframework.stereotype.Component

/**
 * PostSecurityConfigurer는 해당 도메인의 설정 구성을 담당합니다.
 * 보안 정책, 빈 등록, 프로퍼티 매핑 등 실행 구성을 명시합니다.
 */
@Component
class PostSecurityConfigurer : PublicApiRouteContributor {
    override fun publicApiRoutes() =
        listOf(
            PublicApiRouteSpec("/post/api/*/posts", HttpMethod.GET),
            PublicApiRouteSpec("/post/api/*/posts/feed", HttpMethod.GET),
            PublicApiRouteSpec("/post/api/*/posts/feed/cursor", HttpMethod.GET),
            PublicApiRouteSpec("/post/api/*/posts/bootstrap", HttpMethod.GET),
            PublicApiRouteSpec("/post/api/*/posts/explore", HttpMethod.GET),
            PublicApiRouteSpec("/post/api/*/posts/explore/cursor", HttpMethod.GET),
            PublicApiRouteSpec("/post/api/*/posts/related/author", HttpMethod.GET),
            PublicApiRouteSpec("/post/api/*/posts/search", HttpMethod.GET),
            PublicApiRouteSpec("/post/api/*/posts/search/facets", HttpMethod.GET),
            PublicApiRouteSpec("/post/api/*/posts/series", HttpMethod.GET),
            PublicApiRouteSpec("/post/api/*/posts/sitemap", HttpMethod.GET),
            PublicApiRouteSpec("/post/api/*/posts/slug/{slug}", HttpMethod.GET),
            PublicApiRouteSpec("/post/api/*/posts/tags", HttpMethod.GET),
            PublicApiRouteSpec("/post/api/*/posts/wikilink-catalog", HttpMethod.GET),
            PublicApiRouteSpec("/post/api/*/posts/{id:\\d+}", HttpMethod.GET),
            PublicApiRouteSpec("/post/api/*/posts/{id:\\d+}/adjacent", HttpMethod.GET),
            PublicApiRouteSpec("/post/api/*/posts/{id:\\d+}/backlinks", HttpMethod.GET),
            PublicApiRouteSpec("/post/api/*/posts/{id:\\d+}/series", HttpMethod.GET),
            PublicApiRouteSpec("/post/api/*/images/**", HttpMethod.GET),
            PublicApiRouteSpec("/post/api/*/posts/{id:\\d+}/hit", HttpMethod.POST),
            PublicApiRouteSpec("/post/api/*/posts/{id:\\d+}/like", HttpMethod.PUT),
            PublicApiRouteSpec("/post/api/*/posts/{id:\\d+}/like", HttpMethod.DELETE),
        )

    fun configure(authorize: AuthorizeHttpRequestsDsl) {
        publicApiRoutes().forEach { it.authorizePermitAll(authorize) }

        authorize.apply {
            authorize(HttpMethod.POST, "/post/api/*/posts", hasRole("ADMIN"))
            authorize(HttpMethod.POST, "/post/api/*/posts/images", hasRole("ADMIN"))
            authorize(HttpMethod.PUT, "/post/api/*/posts/{id:\\d+}", hasRole("ADMIN"))
            authorize(HttpMethod.DELETE, "/post/api/*/posts/{id:\\d+}", hasRole("ADMIN"))
            authorize(HttpMethod.GET, "/post/api/*/posts/mine", hasRole("ADMIN"))
            authorize(HttpMethod.GET, "/post/api/*/posts/temp", hasRole("ADMIN"))
            authorize(HttpMethod.POST, "/post/api/*/posts/temp", hasRole("ADMIN"))
            authorize(HttpMethod.PUT, "/post/api/*/posts/temp/{id:\\d+}", hasRole("ADMIN"))
        }
    }
}
