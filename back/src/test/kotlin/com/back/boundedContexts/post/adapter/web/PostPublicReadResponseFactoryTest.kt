package com.back.boundedContexts.post.adapter.web

import com.back.boundedContexts.post.application.support.PostCacheTags
import com.back.boundedContexts.post.dto.CursorFeedPageDto
import com.back.boundedContexts.post.dto.FeedPostDto
import com.back.boundedContexts.post.dto.PublicPostSeriesResBody
import com.back.boundedContexts.post.dto.PublicPostsBootstrapDto
import com.back.boundedContexts.post.dto.PublicSearchFacetsResBody
import com.back.boundedContexts.post.dto.PublicSeriesFacetCountDto
import com.back.boundedContexts.post.dto.PublicSeriesPostItemDto
import com.back.boundedContexts.post.dto.PublicSitemapPostItemDto
import com.back.boundedContexts.post.dto.PublicSitemapPostsResBody
import com.back.boundedContexts.post.dto.TagCountDto
import com.back.boundedContexts.post.model.PostSummarySource
import com.back.standard.dto.page.PageDto
import com.back.standard.dto.page.PageableDto
import com.back.standard.dto.post.type1.PostSearchSortType1
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.springframework.http.HttpHeaders
import org.springframework.http.HttpStatus
import org.springframework.mock.web.MockHttpServletRequest
import org.springframework.mock.web.MockHttpServletResponse
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken
import org.springframework.security.core.authority.SimpleGrantedAuthority
import org.springframework.security.core.context.SecurityContextHolder
import java.time.Instant

@DisplayName("PostPublicReadResponseFactory 테스트")
class PostPublicReadResponseFactoryTest {
    private val responseFactory = PostPublicReadResponseFactory()

    @Test
    @DisplayName("공개 read 응답은 Cache-Control, surrogate key, ETag, Server-Timing을 한 번에 조립한다")
    fun respondWithPublicCacheHeadersAndEtag() {
        // given
        val request = MockHttpServletRequest()
        val response = MockHttpServletResponse()
        val policy =
            PublicReadCachePolicy(
                name = "test-max10-smax20-swr30",
                maxAgeSeconds = 10,
                sharedMaxAgeSeconds = 20,
                staleWhileRevalidateSeconds = 30,
            )

        // when
        val result =
            responseFactory.respondWithEtag(
                request = request,
                response = response,
                cachePolicy = policy,
                surrogateKeys = setOf("Post:123", "tag: Kotlin!", "tag: Kotlin!"),
                etagSeed = "post|123|1",
                startedAtNanos = System.nanoTime(),
                body = "payload",
            )

        // then
        assertThat(result.statusCode).isEqualTo(HttpStatus.OK)
        assertThat(result.body).isEqualTo("payload")
        assertThat(response.getHeaders(HttpHeaders.CACHE_CONTROL)).containsExactly(
            "public, max-age=10, s-maxage=20, stale-while-revalidate=30, stale-if-error=50",
        )
        assertThat(response.getHeader("X-Cache-Policy")).isEqualTo("test-max10-smax20-swr30")
        assertThat(response.getHeader("Surrogate-Key")).isEqualTo("post:123 tag:-kotlin")
        assertThat(response.getHeader("Cache-Tag")).isEqualTo("post:123,tag:-kotlin")
        assertThat(response.getHeader(HttpHeaders.ETAG)).startsWith("W/\"").endsWith("\"")
        assertThat(response.getHeader("Server-Timing"))
            .contains("cache-policy;desc=\"test-max10-smax20-swr30\"")
            .contains("origin;dur=")
            .contains("etag-200")
    }

    @Test
    @DisplayName("If-None-Match가 현재 ETag와 맞으면 동일 헤더를 유지하고 304를 반환한다")
    fun respondNotModifiedWhenIfNoneMatchMatchesWeakEtag() {
        // given
        val firstRequest = MockHttpServletRequest()
        val firstResponse = MockHttpServletResponse()
        val policy =
            PublicReadCachePolicy(
                name = "test-max10-smax20-swr30",
                maxAgeSeconds = 10,
                sharedMaxAgeSeconds = 20,
                staleWhileRevalidateSeconds = 30,
            )
        responseFactory.respondWithEtag(
            request = firstRequest,
            response = firstResponse,
            cachePolicy = policy,
            surrogateKeys = setOf("post:123"),
            etagSeed = "post|123|1",
            startedAtNanos = System.nanoTime(),
            body = "payload",
        )
        val etag = requireNotNull(firstResponse.getHeader(HttpHeaders.ETAG))
        val request =
            MockHttpServletRequest().apply {
                addHeader(HttpHeaders.IF_NONE_MATCH, "\"other\", $etag")
            }
        val response = MockHttpServletResponse()

        // when
        val result =
            responseFactory.respondWithEtag(
                request = request,
                response = response,
                cachePolicy = policy,
                surrogateKeys = setOf("post:123"),
                etagSeed = "post|123|1",
                startedAtNanos = System.nanoTime(),
                body = "payload",
            )

        // then
        assertThat(result.statusCode).isEqualTo(HttpStatus.NOT_MODIFIED)
        assertThat(result.body).isNull()
        assertThat(response.status).isEqualTo(MockHttpServletResponse.SC_NOT_MODIFIED)
        assertThat(response.getHeader(HttpHeaders.ETAG)).isEqualTo(etag)
        assertThat(response.getHeader("Server-Timing"))
            .contains("cache;desc=\"etag-304\"")
            .contains("origin;dur=")
            .contains("etag-304")
    }

    @Test
    @DisplayName("no-store 검색 응답은 ETag 없이 private no-store와 cache policy timing만 반환한다")
    fun respondNoStoreWithoutEtag() {
        // given
        val response = MockHttpServletResponse()
        val policy =
            PublicReadCachePolicy(
                name = "search-high-entropy-no-store",
                maxAgeSeconds = 0,
                sharedMaxAgeSeconds = 0,
                staleWhileRevalidateSeconds = 0,
                noStore = true,
            )

        // when
        val result =
            responseFactory.respondNoStore(
                response = response,
                cachePolicy = policy,
                surrogateKeys = setOf("search", "tag:Secret"),
                startedAtNanos = System.nanoTime(),
                originDescription = "search-no-store",
                body = "payload",
            )

        // then
        assertThat(result.statusCode).isEqualTo(HttpStatus.OK)
        assertThat(result.body).isEqualTo("payload")
        assertThat(response.getHeader(HttpHeaders.CACHE_CONTROL)).isEqualTo("private, no-store, max-age=0")
        assertThat(response.getHeader(HttpHeaders.ETAG)).isNull()
        assertThat(response.getHeader("X-Cache-Policy")).isEqualTo("search-high-entropy-no-store")
        assertThat(response.getHeader("Surrogate-Key")).isEqualTo("search tag:secret")
        assertThat(response.getHeader("Server-Timing"))
            .contains("cache-policy;desc=\"search-high-entropy-no-store\"")
            .contains("origin;dur=")
            .contains("search-no-store")
    }

    @Test
    @DisplayName("공개 cache 응답은 음수 TTL을 보정하고 빈 surrogate key면 관련 헤더를 생략한다")
    fun respondWithSafeCachePolicyAndWithoutEmptySurrogateHeaders() {
        // given
        val request = MockHttpServletRequest()
        val response = MockHttpServletResponse()
        val policy =
            PublicReadCachePolicy(
                name = "unsafe-negative-policy",
                maxAgeSeconds = -10,
                sharedMaxAgeSeconds = -5,
                staleWhileRevalidateSeconds = -1,
            )

        // when
        responseFactory.respondWithEtag(
            request = request,
            response = response,
            cachePolicy = policy,
            surrogateKeys = setOf(" !!! ", ""),
            etagSeed = "seed",
            startedAtNanos = System.nanoTime(),
            body = "payload",
        )

        // then
        assertThat(response.getHeader(HttpHeaders.CACHE_CONTROL)).isEqualTo(
            "public, max-age=0, s-maxage=0, stale-while-revalidate=0, stale-if-error=0",
        )
        assertThat(response.getHeader("Surrogate-Key")).isNull()
        assertThat(response.getHeader("Cache-Tag")).isNull()
    }

    @Test
    @DisplayName("토큰 회전으로 Authorization 또는 Set-Cookie가 포함된 공개 read 응답은 private no-store로 강등하고 공유 캐시 헤더를 생략한다")
    fun downgradeToPrivateNoStoreWhenResponseContainsAuthOrSetCookieHeaders() {
        val policy =
            PublicReadCachePolicy(
                name = "feed-max20-smax60-swr60",
                maxAgeSeconds = 20,
                sharedMaxAgeSeconds = 60,
                staleWhileRevalidateSeconds = 60,
            )

        for (headerPair in listOf(
            HttpHeaders.AUTHORIZATION to "Bearer rotated-access-token",
            HttpHeaders.SET_COOKIE to "accessToken=rotated; Path=/; HttpOnly; Secure",
        )) {
            val request = MockHttpServletRequest()
            val response =
                MockHttpServletResponse().apply {
                    addHeader(headerPair.first, headerPair.second)
                }

            val result =
                responseFactory.respondWithEtag(
                    request = request,
                    response = response,
                    cachePolicy = policy,
                    surrogateKeys = setOf("post:123"),
                    etagSeed = "post|123|1",
                    startedAtNanos = System.nanoTime(),
                    body = "payload",
                )

            assertThat(result.statusCode).isEqualTo(HttpStatus.OK)
            assertThat(response.getHeaders(HttpHeaders.CACHE_CONTROL)).containsExactly("private, no-store, max-age=0")
            assertThat(response.getHeader("X-Cache-Policy")).isNull()
            assertThat(response.getHeader("Surrogate-Key")).isNull()
            assertThat(response.getHeader("Cache-Tag")).isNull()
            assertThat(response.getHeader(HttpHeaders.VARY)).contains("Authorization", "Cookie")
        }
    }

    @Test
    @DisplayName("If-None-Match 와일드카드는 현재 ETag와 무관하게 304를 반환한다")
    fun respondNotModifiedWhenIfNoneMatchWildcard() {
        // given
        val request =
            MockHttpServletRequest().apply {
                addHeader(HttpHeaders.IF_NONE_MATCH, "*")
            }
        val response = MockHttpServletResponse()

        // when
        val result =
            responseFactory.respondWithEtag(
                request = request,
                response = response,
                cachePolicy = PostPublicReadCachePolicies.FEED,
                surrogateKeys = emptySet(),
                etagSeed = "any-current-seed",
                startedAtNanos = System.nanoTime(),
                body = "payload",
            )

        // then
        assertThat(result.statusCode).isEqualTo(HttpStatus.NOT_MODIFIED)
        assertThat(response.status).isEqualTo(MockHttpServletResponse.SC_NOT_MODIFIED)
    }

    @Test
    @DisplayName("검색어 cache policy는 공백, 짧은 검색어, 긴 검색어, 고엔트로피 검색어를 구분한다")
    fun resolveSearchReadCachePolicyByKeywordShape() {
        assertThat(responseFactory.resolveSearchReadCachePolicy("   "))
            .isSameAs(PostPublicReadCachePolicies.SEARCH_DEFAULT)
        assertThat(responseFactory.resolveSearchReadCachePolicy("kotlin"))
            .isSameAs(PostPublicReadCachePolicies.SEARCH_DEFAULT)
        assertThat(responseFactory.resolveSearchReadCachePolicy("kotlin spring api"))
            .isSameAs(PostPublicReadCachePolicies.SEARCH_SHORT)
        assertThat(responseFactory.resolveSearchReadCachePolicy("one two three four"))
            .isSameAs(PostPublicReadCachePolicies.SEARCH_NO_STORE)
        assertThat(responseFactory.resolveSearchReadCachePolicy("abcdefghijklmnopqrstuvwxyz12"))
            .isSameAs(PostPublicReadCachePolicies.SEARCH_NO_STORE)
        assertThat(responseFactory.resolveSearchReadCachePolicy("abcd1234efgh5678"))
            .isSameAs(PostPublicReadCachePolicies.SEARCH_NO_STORE)
        assertThat(responseFactory.resolveSearchReadCachePolicy("aaaaaaaaaaaaaaaa"))
            .isSameAs(PostPublicReadCachePolicies.SEARCH_SHORT)
    }

    @Test
    @DisplayName("Weak ETag builder는 공개 read 응답별 변동 필드를 반영한다")
    fun buildWeakEtagsForPublicReadResponses() {
        // given
        val firstPost = feedPost(id = 1L, modifiedAt = Instant.parse("2026-01-01T00:00:00Z"))
        val secondPost = feedPost(id = 2L, modifiedAt = Instant.parse("2026-01-02T00:00:00Z"))
        val page =
            PageDto(
                content = listOf(firstPost, secondPost),
                pageable =
                    PageableDto(
                        pageNumber = 2,
                        pageSize = 10,
                        totalElements = 22,
                        totalPages = 3,
                        numberOfElements = 2,
                    ),
            )
        val cursorFeed =
            CursorFeedPageDto(
                content = listOf(firstPost),
                pageSize = 10,
                hasNext = true,
                nextCursor = "next-1",
            )
        val tags = listOf(TagCountDto(tag = "Kotlin", count = 3), TagCountDto(tag = "Spring", count = 2))
        val bootstrap = PublicPostsBootstrapDto(feed = cursorFeed, tags = tags)
        val etagSupport = PostPublicReadEtagSupport()

        // when
        val pageWeakEtag =
            responseFactory.buildFeedPageWeakEtag(
                source = "search",
                page = 2,
                pageSize = 10,
                sort = PostSearchSortType1.CREATED_AT,
                kw = " kotlin ",
                tag = " spring ",
                data = page,
            )
        val cursorWeakEtag =
            responseFactory.buildCursorFeedWeakEtag(
                source = "feed-cursor",
                pageSize = 10,
                sort = PostSearchSortType1.CREATED_AT,
                cursor = " cursor-1 ",
                tag = " backend ",
                data = cursorFeed,
            )
        val relatedWeakEtag =
            responseFactory.buildRelatedAuthorWeakEtag(
                authorId = 3L,
                excludePostId = null,
                limit = 4,
                posts = listOf(secondPost),
            )
        val bootstrapFeedWeakEtag =
            responseFactory.buildBootstrapWeakEtag(
                pageSize = 10,
                sort = PostSearchSortType1.CREATED_AT,
                tag = "",
                data = bootstrap,
            )
        val bootstrapExploreWeakEtag =
            responseFactory.buildBootstrapWeakEtag(
                pageSize = 10,
                sort = PostSearchSortType1.CREATED_AT,
                tag = "kotlin",
                data = bootstrap,
            )

        // then
        val expectedPageSeed =
            "search|page=2|size=10|sort=CREATED_AT|kw=kotlin|tag=spring|total=22|pages=3|" +
                "items=1:1767225600000:11:13:content=7:Title 1,null,9:Summary 1,9:EXTRACTED:" +
                "author=1:1,6:Author,31:https://example.com/profile.png:slug=null:" +
                "createdAt=1767225600000:publishedAt=-1:published=true:listed=true:tags=1:6:kotlin:category=1:7:backend|" +
                "2:1767312000000:11:13:content=7:Title 2,null,9:Summary 2,9:EXTRACTED:" +
                "author=1:1,6:Author,31:https://example.com/profile.png:slug=null:" +
                "createdAt=1767225600000:publishedAt=-1:published=true:listed=true:tags=1:6:kotlin:category=1:7:backend"
        val expectedCursorItem =
            "1:1767225600000:11:13:content=7:Title 1,null,9:Summary 1,9:EXTRACTED:" +
                "author=1:1,6:Author,31:https://example.com/profile.png:slug=null:" +
                "createdAt=1767225600000:publishedAt=-1:published=true:listed=true:tags=1:6:kotlin:category=1:7:backend"
        val expectedCursorSeed =
            "feed-cursor|size=10|sort=CREATED_AT|cursor=cursor-1|tag=backend|hasNext=true|nextCursor=next-1|items=$expectedCursorItem"
        val expectedRelatedSeed =
            "related-author|authorId=3|excludePostId=0|limit=4|" +
                "items=2:1767312000000:11:13:content=7:Title 2,null,9:Summary 2,9:EXTRACTED:" +
                "author=1:1,6:Author,31:https://example.com/profile.png:slug=null:" +
                "createdAt=1767225600000:publishedAt=-1:published=true:listed=true:tags=1:6:kotlin:category=1:7:backend"

        assertThat(pageWeakEtag).isEqualTo(etagSupport.toWeakEtag(expectedPageSeed))
        assertThat(cursorWeakEtag).isEqualTo(etagSupport.toWeakEtag(expectedCursorSeed))
        assertThat(responseFactory.buildTagsWeakEtag(tags)).isEqualTo(etagSupport.toWeakEtag("Kotlin:3|Spring:2"))
        assertThat(relatedWeakEtag).isEqualTo(etagSupport.toWeakEtag(expectedRelatedSeed))
        assertThat(bootstrapFeedWeakEtag).isEqualTo(
            etagSupport.toWeakEtag(
                "bootstrap-feed-cursor|size=10|sort=CREATED_AT|cursor=|tag=|hasNext=true|nextCursor=next-1|" +
                    "items=$expectedCursorItem|tags=Kotlin:3|Spring:2",
            ),
        )
        assertThat(bootstrapExploreWeakEtag).isEqualTo(
            etagSupport.toWeakEtag(
                "bootstrap-explore-cursor|size=10|sort=CREATED_AT|cursor=|tag=kotlin|hasNext=true|nextCursor=next-1|" +
                    "items=$expectedCursorItem|tags=Kotlin:3|Spring:2",
            ),
        )
        assertThat(bootstrapFeedWeakEtag).isNotEqualTo(bootstrapExploreWeakEtag)
    }

    @Test
    @DisplayName("피드 ETag는 createdAt, tags, category, published, listed 변경과 구분자 포함 문자열에도 충돌 없이 무효화된다")
    fun feedEtagInvalidatesOnMetadataVisibilityAndTagsAndMatchesStreamingDigest() {
        val seedBuilder = PostPublicReadEtagSeedBuilder()
        val base = feedPost(id = 10L, modifiedAt = Instant.parse("2026-01-10T00:00:00Z"))
        val baseEtag =
            seedBuilder.buildFeedPageWeakEtag(
                source = "feed",
                page = 0,
                pageSize = 10,
                sort = PostSearchSortType1.CREATED_AT,
                data = pageOf(base),
            )

        val variants =
            listOf(
                base.copy(createdAt = Instant.parse("2026-01-02T00:00:00Z")),
                base.copy(tags = listOf("kotlin", "spring")),
                base.copy(category = listOf("infra")),
                base.copy(published = false),
                base.copy(listed = false),
                base.copy(tags = listOf("한글,태그")),
                base.copy(tags = listOf("한글", "태그")),
            )

        val seenWeakEtags = mutableSetOf(baseEtag)
        variants.forEach { variant ->
            val data = pageOf(variant)
            val weakEtag =
                seedBuilder.buildFeedPageWeakEtag(
                    source = "feed",
                    page = 0,
                    pageSize = 10,
                    sort = PostSearchSortType1.CREATED_AT,
                    data = data,
                )
            assertThat(weakEtag).startsWith("W/\"").endsWith("\"")
            assertThat(seenWeakEtags.add(weakEtag)).isTrue()
        }
    }

    @Test
    @DisplayName("Weak ETag builder는 기본 검색어와 non-null 제외 post id 경로를 안정적으로 직렬화한다")
    fun buildWeakEtagsWithDefaultFiltersAndExcludedPost() {
        // given
        val post = feedPost(id = 7L, modifiedAt = Instant.parse("2026-01-07T00:00:00Z"))
        val page =
            PageDto(
                content = listOf(post),
                pageable =
                    PageableDto(
                        pageNumber = 0,
                        pageSize = 20,
                        totalElements = 1,
                        totalPages = 1,
                        numberOfElements = 1,
                    ),
            )
        val cursorFeed =
            CursorFeedPageDto(
                content = listOf(post),
                pageSize = 20,
                hasNext = false,
                nextCursor = null,
            )
        val seedBuilder = PostPublicReadEtagSeedBuilder()

        // when
        val defaultPageWeakEtag =
            seedBuilder.buildFeedPageWeakEtag(
                source = "feed",
                page = 0,
                pageSize = 20,
                sort = PostSearchSortType1.CREATED_AT,
                data = page,
            )
        val explicitEmptyPageWeakEtag =
            seedBuilder.buildFeedPageWeakEtag(
                source = "feed",
                page = 0,
                pageSize = 20,
                sort = PostSearchSortType1.CREATED_AT,
                kw = "",
                tag = "",
                data = page,
            )
        val defaultCursorWeakEtag =
            seedBuilder.buildCursorFeedWeakEtag(
                source = "feed-cursor",
                pageSize = 20,
                sort = PostSearchSortType1.CREATED_AT,
                cursor = null,
                data = cursorFeed,
            )
        val explicitEmptyCursorWeakEtag =
            seedBuilder.buildCursorFeedWeakEtag(
                source = "feed-cursor",
                pageSize = 20,
                sort = PostSearchSortType1.CREATED_AT,
                cursor = "",
                tag = "",
                data = cursorFeed,
            )
        val relatedWithoutExcludeWeakEtag =
            seedBuilder.buildRelatedAuthorWeakEtag(
                authorId = 3L,
                excludePostId = null,
                limit = 4,
                posts = listOf(post),
            )
        val relatedWithExcludeWeakEtag =
            seedBuilder.buildRelatedAuthorWeakEtag(
                authorId = 3L,
                excludePostId = 7L,
                limit = 4,
                posts = listOf(post),
            )

        // then
        assertThat(defaultPageWeakEtag).isEqualTo(explicitEmptyPageWeakEtag)
        assertThat(defaultCursorWeakEtag).isEqualTo(explicitEmptyCursorWeakEtag)
        assertThat(relatedWithExcludeWeakEtag).isNotEqualTo(relatedWithoutExcludeWeakEtag)
    }

    @Test
    @DisplayName("Weak ETag builder는 작성자 표현 및 slug 필드 변경을 공개 read 표현 변경으로 반영한다")
    fun buildWeakEtagsWithAuthorRepresentationFields() {
        val basePost = feedPost(id = 1L, modifiedAt = Instant.parse("2026-01-01T00:00:00Z"))
        val renamedPost = basePost.copy(authorName = "Renamed Author")
        val slugChangedPost = basePost.copy(slug = "custom-slug")
        val profileChangedPost = basePost.copy(authorProfileImgUrl = "https://example.com/profile-v2.png")

        val baseFeedEtag = responseFactory.buildFeedPageWeakEtag("feed", 0, 10, PostSearchSortType1.CREATED_AT, data = pageOf(basePost))

        assertThat(responseFactory.buildFeedPageWeakEtag("feed", 0, 10, PostSearchSortType1.CREATED_AT, data = pageOf(renamedPost)))
            .isNotEqualTo(baseFeedEtag)
        assertThat(
            responseFactory.buildFeedPageWeakEtag("feed", 0, 10, PostSearchSortType1.CREATED_AT, data = pageOf(slugChangedPost)),
        ).isNotEqualTo(baseFeedEtag)
        assertThat(
            responseFactory.buildFeedPageWeakEtag("feed", 0, 10, PostSearchSortType1.CREATED_AT, data = pageOf(profileChangedPost)),
        ).isNotEqualTo(baseFeedEtag)
    }

    @Test
    @DisplayName("canonical summary와 공개 목록 필드 변경은 feed Weak ETag를 변경한다")
    fun buildWeakEtagsWithPublicContentFields() {
        val basePost = feedPost(id = 1L, modifiedAt = Instant.parse("2026-01-01T00:00:00Z"))
        val baseFeedEtag =
            responseFactory.buildFeedPageWeakEtag(
                "feed",
                0,
                10,
                PostSearchSortType1.CREATED_AT,
                data = pageOf(basePost),
            )

        val titleChangedFeed = basePost.copy(title = "Title v2")
        val summaryChangedFeed = basePost.copy(summary = "Summary v2")
        val summarySourceChangedFeed = basePost.copy(summarySource = PostSummarySource.MANUAL)
        assertThat(
            responseFactory.buildFeedPageWeakEtag(
                "feed",
                0,
                10,
                PostSearchSortType1.CREATED_AT,
                data = pageOf(titleChangedFeed),
            ),
        ).isNotEqualTo(baseFeedEtag)
        assertThat(
            responseFactory.buildFeedPageWeakEtag(
                "feed",
                0,
                10,
                PostSearchSortType1.CREATED_AT,
                data = pageOf(summarySourceChangedFeed),
            ),
        ).isNotEqualTo(baseFeedEtag)
        assertThat(
            responseFactory.buildFeedPageWeakEtag(
                "feed",
                0,
                10,
                PostSearchSortType1.CREATED_AT,
                data = pageOf(summaryChangedFeed),
            ),
        ).isNotEqualTo(baseFeedEtag)
        assertThat(
            responseFactory.buildFeedPageWeakEtag(
                "feed",
                0,
                10,
                PostSearchSortType1.CREATED_AT,
                data = pageOf(basePost.copy(thumbnail = "")),
            ),
        ).isNotEqualTo(baseFeedEtag)
    }

    @Test
    @DisplayName("공개 read cache policy registry는 모든 endpoint 정책을 노출한다")
    fun exposeAllPublicReadCachePolicies() {
        val policies =
            listOf(
                PostPublicReadCachePolicies.FEED,
                PostPublicReadCachePolicies.FEED_CURSOR,
                PostPublicReadCachePolicies.EXPLORE,
                PostPublicReadCachePolicies.EXPLORE_CURSOR,
                PostPublicReadCachePolicies.SEARCH_DEFAULT,
                PostPublicReadCachePolicies.SEARCH_SHORT,
                PostPublicReadCachePolicies.SEARCH_NO_STORE,
                PostPublicReadCachePolicies.TAGS,
                PostPublicReadCachePolicies.BOOTSTRAP,
                PostPublicReadCachePolicies.DETAIL,
                PostPublicReadCachePolicies.RELATED_AUTHOR,
            )

        assertThat(policies.map { it.name }).containsExactly(
            "feed-max20-smax60-swr60",
            "feed-cursor-max20-smax60-swr60",
            "explore-max20-smax60-swr60",
            "explore-cursor-max20-smax60-swr60",
            "search-max15-smax45-swr45",
            "search-short-max5-smax10-swr15",
            "search-high-entropy-no-store",
            "tags-max60-smax300-swr300",
            "bootstrap-max20-smax60-swr60",
            "detail-max15-smax60-swr60",
            "related-author-max15-smax45-swr45",
        )
        assertThat(PostPublicReadCachePolicies.SEARCH_NO_STORE.noStore).isTrue()
        assertThat(PostPublicReadCachePolicies.DETAIL.noStore).isFalse()
        assertThat(PostPublicReadCachePolicies.DETAIL.varyOnCredentials).isTrue()
        assertThat(PostPublicReadCachePolicies.DETAIL.maxAgeSeconds).isEqualTo(15)
        assertThat(PostPublicReadCachePolicies.DETAIL.sharedMaxAgeSeconds).isEqualTo(60)
        assertThat(PostPublicReadCachePolicies.DETAIL.staleWhileRevalidateSeconds).isEqualTo(60)
        assertThat(PostPublicReadCachePolicies.RELATED_AUTHOR.sharedMaxAgeSeconds).isEqualTo(45)
        assertThat(PostPublicReadCachePolicies.SITEMAP.name).isEqualTo("sitemap-max60-smax300-swr300")
        assertThat(PostPublicReadCachePolicies.SITEMAP.maxAgeSeconds).isEqualTo(60)
        assertThat(PostPublicReadCachePolicies.SITEMAP.sharedMaxAgeSeconds).isEqualTo(300)
        assertThat(PostPublicReadCachePolicies.SITEMAP.staleWhileRevalidateSeconds).isEqualTo(300)
    }

    @Test
    @DisplayName("PostCacheTags는 정규화된 태그 슬러그와 12자리 SHA-256 지문 및 쓰기 무효화 태그 집합을 생성한다")
    fun buildPostCacheTagsDeterministically() {
        val emptyTag = PostCacheTags.byTag("   ")
        val symbolOnlyTag = PostCacheTags.byTag(" 한글태그! ")
        val asciiTag = PostCacheTags.byTag(" Kotlin  Spring! ")
        val invalidationTags =
            PostCacheTags.writeInvalidationTags(
                postId = 42L,
            )
        val invalidationTagsWithBeforeAfter =
            PostCacheTags.writeInvalidationTags(
                postId = 42L,
                beforeTags = listOf("Kotlin"),
                afterTags = listOf("Spring"),
            )

        assertThat(emptyTag).isEqualTo("post-tag-empty")
        assertThat(symbolOnlyTag).matches("^post-tag-[0-9a-f]{12}$")
        assertThat(asciiTag).matches("^post-tag-kotlin-spring-[0-9a-f]{12}$")
        assertThat(invalidationTags).contains(
            PostCacheTags.LIST,
            PostCacheTags.SITEMAP,
            PostCacheTags.DETAIL,
            "post-id-42",
        )
        assertThat(invalidationTagsWithBeforeAfter).contains(
            PostCacheTags.byTag("Kotlin"),
            PostCacheTags.byTag("Spring"),
        )
    }

    @Test
    @DisplayName("스트리밍 Weak ETag는 문자열 시드 SHA-256과 바이트 단위로 동일하며 200과 304를 일관되게 응답한다")
    fun streamingWeakEtagMatchesSeedHashParity() {
        val etagSupport = PostPublicReadEtagSupport()
        val unicodePost =
            feedPost(id = 99L, modifiedAt = Instant.parse("2026-11-14T01:23:45.678Z")).copy(
                title = "한글 제목 🚀 \uD83D\uDE80",
                thumbnail = null,
                summary = "요약 텍스트 — 특수문자 포함",
                authorName = "작성자 이름",
                authorProfileImgUrl = "https://cdn.example.com/p.webp?v=1",
                likesCount = 1234,
                hitCount = 56789,
            )
        val pageData = pageOf(unicodePost)
        val cursorData =
            CursorFeedPageDto(
                content = listOf(unicodePost),
                pageSize = 10,
                hasNext = true,
                nextCursor = "1:2:3:99:CREATED_AT:abc",
            )
        val tags = listOf(TagCountDto("Kotlin", 3), TagCountDto("한글태그", 1))
        val bootstrap = PublicPostsBootstrapDto(feed = cursorData, tags = tags)

        val expectedUnicodeItem =
            "99:1794619425678:1234:56789:" +
                "content=${unicodePost.title.length}:${unicodePost.title}," +
                "null,${unicodePost.summary.length}:${unicodePost.summary},9:EXTRACTED:" +
                "author=1:1,${unicodePost.authorName.length}:${unicodePost.authorName}," +
                "${unicodePost.authorProfileImgUrl.length}:${unicodePost.authorProfileImgUrl}:slug=null:" +
                "createdAt=1767225600000:publishedAt=-1:published=true:listed=true:" +
                "tags=1:6:kotlin:category=1:7:backend"

        assertThat(responseFactory.buildFeedPageWeakEtag("feed", 2, 10, PostSearchSortType1.HIT_COUNT, " kw ", " tag ", pageData))
            .isEqualTo(
                etagSupport.toWeakEtag(
                    "feed|page=2|size=10|sort=HIT_COUNT|kw=kw|tag=tag|total=1|pages=1|items=$expectedUnicodeItem",
                ),
            )
        assertThat(
            responseFactory.buildCursorFeedWeakEtag(
                "feed-cursor",
                10,
                PostSearchSortType1.LIKES_COUNT,
                " 1:2:3 ",
                " tag ",
                cursorData,
            ),
        ).isEqualTo(
            etagSupport.toWeakEtag(
                "feed-cursor|size=10|sort=LIKES_COUNT|cursor=1:2:3|tag=tag|hasNext=true|" +
                    "nextCursor=1:2:3:99:CREATED_AT:abc|items=$expectedUnicodeItem",
            ),
        )
        assertThat(responseFactory.buildTagsWeakEtag(tags))
            .isEqualTo(etagSupport.toWeakEtag("Kotlin:3|한글태그:1"))
        assertThat(responseFactory.buildRelatedAuthorWeakEtag(7L, null, 4, listOf(unicodePost)))
            .isEqualTo(
                etagSupport.toWeakEtag(
                    "related-author|authorId=7|excludePostId=0|limit=4|items=$expectedUnicodeItem",
                ),
            )
        assertThat(responseFactory.buildBootstrapWeakEtag(10, PostSearchSortType1.CREATED_AT, "Kotlin", bootstrap))
            .isEqualTo(
                etagSupport.toWeakEtag(
                    "bootstrap-explore-cursor|size=10|sort=CREATED_AT|cursor=|tag=Kotlin|hasNext=true|" +
                        "nextCursor=1:2:3:99:CREATED_AT:abc|items=$expectedUnicodeItem|tags=Kotlin:3|한글태그:1",
                ),
            )

        val weakEtag = responseFactory.buildTagsWeakEtag(tags)
        val res200 = MockHttpServletResponse()
        val ok =
            responseFactory.respondWithWeakEtag(
                request = MockHttpServletRequest("GET", "/post/api/v1/posts/tags"),
                response = res200,
                cachePolicy = PostPublicReadCachePolicies.TAGS,
                surrogateKeys = setOf(PostCacheTags.TAGS),
                weakEtag = weakEtag,
                startedAtNanos = System.nanoTime(),
                body = tags,
            )
        assertThat(ok.statusCode.value()).isEqualTo(200)
        assertThat(res200.getHeader(HttpHeaders.ETAG)).isEqualTo(weakEtag)

        val req304 = MockHttpServletRequest("GET", "/post/api/v1/posts/tags").apply { addHeader(HttpHeaders.IF_NONE_MATCH, weakEtag) }
        val res304 = MockHttpServletResponse()
        val notModified =
            responseFactory.respondWithWeakEtag(
                request = req304,
                response = res304,
                cachePolicy = PostPublicReadCachePolicies.TAGS,
                surrogateKeys = setOf(PostCacheTags.TAGS),
                weakEtag = weakEtag,
                startedAtNanos = System.nanoTime(),
                body = tags,
            )
        assertThat(notModified.statusCode.value()).isEqualTo(304)

        val defaultFeedWeakEtag =
            responseFactory.buildFeedPageWeakEtag(
                source = "feed",
                page = 0,
                pageSize = 10,
                sort = PostSearchSortType1.CREATED_AT,
                data = pageOf(unicodePost),
            )
        val defaultCursorWeakEtag =
            responseFactory.buildCursorFeedWeakEtag(
                source = "feed-cursor",
                pageSize = 10,
                sort = PostSearchSortType1.CREATED_AT,
                cursor = null,
                data = cursorData,
            )
        assertThat(defaultFeedWeakEtag).isNotBlank()
        assertThat(defaultCursorWeakEtag)
            .isEqualTo(
                etagSupport.toWeakEtag(
                    "feed-cursor|size=10|sort=CREATED_AT|cursor=|tag=|hasNext=true|" +
                        "nextCursor=1:2:3:99:CREATED_AT:abc|items=$expectedUnicodeItem",
                ),
            )

        val seedBuilder = PostPublicReadEtagSeedBuilder()
        assertThat(
            seedBuilder.buildFeedPageWeakEtag(
                source = "feed",
                page = 0,
                pageSize = 10,
                sort = PostSearchSortType1.CREATED_AT,
                data = pageOf(unicodePost),
            ),
        ).isEqualTo(defaultFeedWeakEtag)
        assertThat(
            seedBuilder.buildCursorFeedWeakEtag(
                source = "feed-cursor",
                pageSize = 10,
                sort = PostSearchSortType1.CREATED_AT,
                cursor = null,
                data = cursorData,
            ),
        ).isEqualTo(defaultCursorWeakEtag)

        val createdAt = Instant.parse("2026-11-18T01:02:03Z")
        val modifiedAt = Instant.parse("2026-11-18T02:03:04Z")
        val item1 = PublicSitemapPostItemDto(id = 10L, createdAt = createdAt, modifiedAt = modifiedAt)
        val item2 = PublicSitemapPostItemDto(id = 9L, createdAt = createdAt, modifiedAt = modifiedAt)
        val emptySitemap = PublicSitemapPostsResBody(emptyList())
        val populatedSitemap = PublicSitemapPostsResBody(listOf(item1, item2))
        assertThat(item1.id).isEqualTo(10L)
        assertThat(item1.createdAt).isEqualTo(createdAt)
        assertThat(item1.modifiedAt).isEqualTo(modifiedAt)
        assertThat(populatedSitemap.items).hasSize(2)

        val emptyTag = responseFactory.buildSitemapWeakEtag(100, emptySitemap)
        val oneItemTag = responseFactory.buildSitemapWeakEtag(100, PublicSitemapPostsResBody(listOf(item1)))
        val multiItemTag = responseFactory.buildSitemapWeakEtag(100, populatedSitemap)
        val differentLimitTag = responseFactory.buildSitemapWeakEtag(50, populatedSitemap)
        assertThat(emptyTag).startsWith("W/\"").endsWith("\"")
        assertThat(oneItemTag).isNotEqualTo(emptyTag)
        assertThat(multiItemTag).isNotEqualTo(oneItemTag)
        assertThat(differentLimitTag).isNotEqualTo(multiItemTag)

        val emptySeries = PublicPostSeriesResBody(seriesName = null, items = emptyList())
        val unorderedSeriesItem =
            PublicSeriesPostItemDto(
                id = 1L,
                title = "첫 글",
                seriesOrder = null,
                createdAt = createdAt,
            )
        val orderedSeriesItem =
            PublicSeriesPostItemDto(
                id = 1L,
                title = "첫 글",
                seriesOrder = 1,
                createdAt = createdAt,
            )
        val emptySeriesTag = responseFactory.buildSeriesWeakEtag(1L, emptySeries)
        val unorderedSeriesTag =
            seedBuilder.buildSeriesWeakEtag(
                1L,
                PublicPostSeriesResBody(seriesName = "Series", items = listOf(unorderedSeriesItem)),
            )
        val orderedSeriesTag =
            responseFactory.buildSeriesWeakEtag(
                1L,
                PublicPostSeriesResBody(seriesName = "Series", items = listOf(orderedSeriesItem)),
            )
        val renamedTitleSeriesTag =
            responseFactory.buildSeriesWeakEtag(
                1L,
                PublicPostSeriesResBody(
                    seriesName = "Series",
                    items = listOf(orderedSeriesItem.copy(title = "개정 첫 글")),
                ),
            )
        assertThat(emptySeriesTag).startsWith("W/\"").endsWith("\"")
        assertThat(unorderedSeriesTag).isNotEqualTo(emptySeriesTag)
        assertThat(orderedSeriesTag).isNotEqualTo(unorderedSeriesTag)
        assertThat(renamedTitleSeriesTag).isNotEqualTo(orderedSeriesTag)
    }

    @Test
    @DisplayName("상세 DETAIL 정책은 익명 요청에 weak ETag와 Vary를 적용하고 인증·쿠키·응답 토큰 요청은 Fail-Closed private no-store로 강등한다")
    fun detailPolicyEnforcesFailClosedIsolationForCredentialedRequests() {
        val createdAt = Instant.parse("2026-04-01T00:00:00Z")
        val publishedAt = Instant.parse("2026-04-02T00:00:00Z")
        val detail =
            com.back.boundedContexts.post.dto.PostWithContentDto(
                id = 700L,
                createdAt = createdAt,
                modifiedAt = publishedAt,
                authorId = 1L,
                authorName = "Author",
                authorProfileImageUrl = "https://cdn.example.com/p.webp",
                title = "Detail Title",
                content = "Detail Content",
                contentHtml = "<p>Detail Content</p>",
                version = 1L,
                published = true,
                listed = true,
                likesCount = 1,
                hitCount = 2,
                publishedAt = publishedAt,
            )
        val baseEtag = responseFactory.buildPostDetailWeakEtag(detail)
        val shiftedPublishedAtEtag =
            responseFactory.buildPostDetailWeakEtag(detail.copy(publishedAt = publishedAt.plusSeconds(60)))
        val withImageMetadataEtag =
            responseFactory.buildPostDetailWeakEtag(
                detail.copy(
                    imageMetadata =
                        mapOf(
                            "/post/api/v1/images/posts/2026/12/a.webp" to
                                com.back.boundedContexts.post.dto
                                    .PostImageMetadataDto(1200, 630, "hash123"),
                            "/post/api/v1/images/posts/2026/12/b.avif" to
                                com.back.boundedContexts.post.dto
                                    .PostImageMetadataDto(640, 480, null),
                        ),
                ),
            )
        assertThat(baseEtag).startsWith("W/\"")
        assertThat(shiftedPublishedAtEtag).isNotEqualTo(baseEtag)
        assertThat(withImageMetadataEtag).isNotEqualTo(baseEtag)

        val anonResponse = MockHttpServletResponse()
        val anonResult =
            responseFactory.respondWithWeakEtag(
                request = MockHttpServletRequest(),
                response = anonResponse,
                cachePolicy = PostPublicReadCachePolicies.DETAIL,
                surrogateKeys = setOf("post:detail", "post:700"),
                weakEtag = baseEtag,
                startedAtNanos = System.nanoTime(),
                body = detail,
            )
        assertThat(anonResult.statusCode).isEqualTo(HttpStatus.OK)
        assertThat(anonResponse.getHeader(HttpHeaders.ETAG)).isEqualTo(baseEtag)
        assertThat(anonResponse.getHeader(HttpHeaders.CACHE_CONTROL))
            .isEqualTo("public, max-age=15, s-maxage=60, stale-while-revalidate=60, stale-if-error=120")
        assertThat(anonResponse.getHeaders(HttpHeaders.VARY).joinToString(", "))
            .contains("Authorization", "Cookie")

        val credentialRequests =
            listOf(
                MockHttpServletRequest().apply { addHeader(HttpHeaders.AUTHORIZATION, "Bearer abc") },
                MockHttpServletRequest().apply { setCookies(jakarta.servlet.http.Cookie("accessToken", "tok")) },
                MockHttpServletRequest().apply { setCookies(jakarta.servlet.http.Cookie("refreshToken", "rtok")) },
                MockHttpServletRequest().apply { setCookies(jakarta.servlet.http.Cookie("sessionKey", "skey")) },
                MockHttpServletRequest().apply { setCookies(jakarta.servlet.http.Cookie("apiKey", "akey")) },
            )
        credentialRequests.forEach { request ->
            request.addHeader(HttpHeaders.IF_NONE_MATCH, baseEtag)
            val response = MockHttpServletResponse()
            val result =
                responseFactory.respondWithWeakEtag(
                    request = request,
                    response = response,
                    cachePolicy = PostPublicReadCachePolicies.DETAIL,
                    surrogateKeys = setOf("post:detail", "post:700"),
                    weakEtag = baseEtag,
                    startedAtNanos = System.nanoTime(),
                    body = detail,
                )
            assertThat(result.statusCode).isEqualTo(HttpStatus.OK)
            assertThat(response.getHeader(HttpHeaders.CACHE_CONTROL)).isEqualTo("private, no-store, max-age=0")
            assertThat(response.getHeader(HttpHeaders.ETAG)).isNull()
            assertThat(response.getHeader("Surrogate-Key")).isNull()
            assertThat(response.getHeader("Cache-Tag")).isNull()
            assertThat(response.getHeaders(HttpHeaders.VARY).joinToString(", "))
                .contains("Authorization", "Cookie")
        }

        // Non-auth cookies alone must NOT leak auth cookies, while SecurityContext auth triggers fail-closed isolation
        val authContext =
            SecurityContextHolder.createEmptyContext().apply {
                authentication =
                    UsernamePasswordAuthenticationToken(
                        "admin",
                        "pw",
                        listOf(SimpleGrantedAuthority("ROLE_ADMIN")),
                    )
            }
        SecurityContextHolder.setContext(authContext)
        try {
            val authResponse = MockHttpServletResponse()
            val authResult =
                responseFactory.respondWithWeakEtag(
                    request =
                        MockHttpServletRequest()
                            .apply { addHeader(HttpHeaders.IF_NONE_MATCH, "*") },
                    response = authResponse,
                    cachePolicy = PostPublicReadCachePolicies.DETAIL,
                    surrogateKeys = setOf("post:detail", "post:700"),
                    weakEtag = baseEtag,
                    startedAtNanos = System.nanoTime(),
                    body = detail,
                )
            assertThat(authResult.statusCode).isEqualTo(HttpStatus.OK)
            assertThat(authResponse.getHeader(HttpHeaders.CACHE_CONTROL)).isEqualTo("private, no-store, max-age=0")
            assertThat(authResponse.getHeader(HttpHeaders.ETAG)).isNull()
            assertThat(authResponse.getHeader("Surrogate-Key")).isNull()
        } finally {
            SecurityContextHolder.clearContext()
        }
    }

    @Test
    @DisplayName("검색 시리즈·패싯 ETag 빌더와 Authorization/Set-Cookie 응답의 캐시 헤더 다운그레이드를 검증한다")
    fun buildSearchPageAndFacetsWeakEtagsAndDowngradePrivateCacheHeaders() {
        val highlightedPost =
            feedPost(id = 3L, modifiedAt = Instant.parse("2026-01-03T00:00:00Z")).copy(
                highlightSnippet = "<mark>Kotlin</mark>",
            )
        val defaultSearchPage = pageOf(highlightedPost)
        val defaultSeriesEtag =
            responseFactory.buildSearchPageWeakEtag(
                source = "search",
                page = 1,
                pageSize = 10,
                sort = PostSearchSortType1.CREATED_AT,
                data = defaultSearchPage,
            )
        val seriesEtag =
            responseFactory.buildSearchPageWeakEtag(
                source = "search-series",
                page = 1,
                pageSize = 10,
                sort = PostSearchSortType1.RELEVANCE,
                kw = "kotlin",
                tag = "backend",
                series = "Compiler Deep Dive",
                data = defaultSearchPage,
            )
        assertThat(seriesEtag).isNotEqualTo(defaultSeriesEtag)
        val directSeedBuilderDefaultEtag =
            PostPublicReadEtagSeedBuilder().buildSearchPageWeakEtag(
                source = "search",
                page = 1,
                pageSize = 10,
                sort = PostSearchSortType1.CREATED_AT,
                data = defaultSearchPage,
            )
        assertThat(directSeedBuilderDefaultEtag).isEqualTo(defaultSeriesEtag)

        val facetsBody =
            PublicSearchFacetsResBody(
                tags = listOf(TagCountDto(tag = "kotlin", count = 4)),
                series = listOf(PublicSeriesFacetCountDto(seriesName = "Compiler Deep Dive", count = 2L)),
                totalPosts = 4L,
            )
        val facetsEtag =
            responseFactory.buildSearchFacetsWeakEtag(
                kw = "kotlin",
                tag = "",
                series = "Compiler Deep Dive",
                data = facetsBody,
            )
        val changedFacetsEtag =
            responseFactory.buildSearchFacetsWeakEtag(
                kw = "kotlin",
                tag = "other",
                series = "Compiler Deep Dive",
                data = facetsBody.copy(totalPosts = 5L),
            )
        assertThat(facetsEtag).isNotEqualTo(changedFacetsEtag)

        val headerWriter = PostPublicReadCacheHeaderWriter()
        val cookieResponse =
            MockHttpServletResponse().apply {
                addHeader(HttpHeaders.SET_COOKIE, "accessToken=abc; Path=/; HttpOnly")
            }
        headerWriter.applyPublicReadCacheHeaders(
            response = cookieResponse,
            policy = PostPublicReadCachePolicies.FEED,
            surrogateKeys = setOf("feed"),
        )
        assertThat(cookieResponse.getHeader(HttpHeaders.CACHE_CONTROL)).isEqualTo("private, no-store, max-age=0")
        assertThat(cookieResponse.getHeader(HttpHeaders.VARY)).contains("Authorization", "Cookie")
    }

    @Test
    @DisplayName("301 slug 리다이렉트 응답은 UTF-8 Location, X-Canonical-Post-Slug, 비중복 Server-Timing을 설정한다")
    fun respondSlugRedirectSetsCanonicalHeadersAndSingleCachePolicyMetric() {
        val anonRequest = MockHttpServletRequest("GET", "/post/api/v1/posts/slug/old-slug")
        val anonResponse = MockHttpServletResponse()

        val anonEntity =
            responseFactory.respondSlugRedirect(
                request = anonRequest,
                response = anonResponse,
                targetSlug = "한글-새-슬러그",
                startedAtNanos = System.nanoTime(),
            )

        assertThat(anonEntity.statusCode).isEqualTo(HttpStatus.MOVED_PERMANENTLY)
        assertThat(anonEntity.headers.getFirst(HttpHeaders.LOCATION))
            .isEqualTo("/post/api/v1/posts/slug/%ED%95%9C%EA%B8%80-%EC%83%88-%EC%8A%AC%EB%9F%AC%EA%B7%B8")
        assertThat(anonEntity.headers.getFirst("X-Canonical-Post-Slug"))
            .isEqualTo("%ED%95%9C%EA%B8%80-%EC%83%88-%EC%8A%AC%EB%9F%AC%EA%B7%B8")
        assertThat(anonResponse.getHeader(HttpHeaders.CACHE_CONTROL)).contains("public")
        val anonServerTiming = anonResponse.getHeaders("Server-Timing").joinToString(",")
        assertThat(anonServerTiming.split("cache-policy;desc=").size - 1).isEqualTo(1)

        val authRequest =
            MockHttpServletRequest("GET", "/post/api/v1/posts/slug/old-slug").apply {
                addHeader(HttpHeaders.AUTHORIZATION, "Bearer secret-token")
            }
        val authResponse = MockHttpServletResponse()
        val authEntity =
            responseFactory.respondSlugRedirect(
                request = authRequest,
                response = authResponse,
                targetSlug = "new-ascii-slug",
                startedAtNanos = System.nanoTime(),
            )

        assertThat(authEntity.statusCode).isEqualTo(HttpStatus.MOVED_PERMANENTLY)
        assertThat(authEntity.headers.getFirst(HttpHeaders.LOCATION))
            .isEqualTo("/post/api/v1/posts/slug/new-ascii-slug")
        assertThat(authEntity.headers.getFirst("X-Canonical-Post-Slug")).isEqualTo("new-ascii-slug")
        assertThat(authResponse.getHeader(HttpHeaders.CACHE_CONTROL)).isEqualTo("private, no-store, max-age=0")
        val authServerTiming = authResponse.getHeaders("Server-Timing").joinToString(",")
        assertThat(authServerTiming.split("cache-policy;desc=").size - 1).isEqualTo(1)
    }

    private fun feedPost(
        id: Long,
        modifiedAt: Instant,
    ): FeedPostDto =
        FeedPostDto(
            id = id,
            createdAt = Instant.parse("2026-01-01T00:00:00Z"),
            modifiedAt = modifiedAt,
            authorId = 1L,
            authorName = "Author",
            authorProfileImgUrl = "https://example.com/profile.png",
            title = "Title $id",
            thumbnail = null,
            summary = "Summary $id",
            summarySource = PostSummarySource.EXTRACTED,
            tags = listOf("kotlin"),
            category = listOf("backend"),
            published = true,
            listed = true,
            likesCount = 11,
            hitCount = 13,
        )

    private fun pageOf(post: FeedPostDto): PageDto<FeedPostDto> =
        PageDto(
            content = listOf(post),
            pageable =
                PageableDto(
                    pageNumber = 0,
                    pageSize = 10,
                    totalElements = 1,
                    totalPages = 1,
                    numberOfElements = 1,
                ),
        )
}
