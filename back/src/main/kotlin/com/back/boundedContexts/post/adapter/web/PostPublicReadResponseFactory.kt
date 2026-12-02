package com.back.boundedContexts.post.adapter.web

import com.back.boundedContexts.post.dto.AdjacentPostsDto
import com.back.boundedContexts.post.dto.CursorFeedPageDto
import com.back.boundedContexts.post.dto.FeedPostDto
import com.back.boundedContexts.post.dto.PostDto
import com.back.boundedContexts.post.dto.PostWithContentDto
import com.back.boundedContexts.post.dto.PublicPostBacklinksResBody
import com.back.boundedContexts.post.dto.PublicPostsBootstrapDto
import com.back.boundedContexts.post.dto.PublicSearchFacetsResBody
import com.back.boundedContexts.post.dto.PublicSeriesArchiveListResBody
import com.back.boundedContexts.post.dto.PublicSitemapPostsResBody
import com.back.boundedContexts.post.dto.PublicWikilinkCatalogResBody
import com.back.boundedContexts.post.dto.TagCountDto
import com.back.global.security.config.AuthCookieNames
import com.back.standard.dto.page.PageDto
import com.back.standard.dto.post.type1.PostSearchSortType1
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.http.HttpHeaders
import org.springframework.http.HttpStatus
import org.springframework.http.ResponseEntity
import org.springframework.security.authentication.AnonymousAuthenticationToken
import org.springframework.security.core.context.SecurityContextHolder
import org.springframework.stereotype.Component

@Component
class PostPublicReadResponseFactory(
    private val cacheHeaderWriter: PostPublicReadCacheHeaderWriter = PostPublicReadCacheHeaderWriter(),
    private val serverTimingWriter: PostPublicReadServerTimingWriter = PostPublicReadServerTimingWriter(),
    private val etagSupport: PostPublicReadEtagSupport = PostPublicReadEtagSupport(),
    private val etagSeedBuilder: PostPublicReadEtagSeedBuilder = PostPublicReadEtagSeedBuilder(),
    private val searchCachePolicyResolver: PostSearchCachePolicyResolver = PostSearchCachePolicyResolver(),
) {
    fun <T : Any> respondWithEtag(
        request: HttpServletRequest,
        response: HttpServletResponse,
        cachePolicy: PublicReadCachePolicy,
        surrogateKeys: Set<String>,
        etagSeed: String,
        startedAtNanos: Long,
        body: T,
    ): ResponseEntity<T> =
        respondWithResolvedEtag(
            request = request,
            response = response,
            cachePolicy = cachePolicy,
            surrogateKeys = surrogateKeys,
            etag = etagSupport.toWeakEtag(etagSeed),
            startedAtNanos = startedAtNanos,
            body = body,
        )

    fun <T : Any> respondWithWeakEtag(
        request: HttpServletRequest,
        response: HttpServletResponse,
        cachePolicy: PublicReadCachePolicy,
        surrogateKeys: Set<String>,
        weakEtag: String,
        startedAtNanos: Long,
        body: T,
    ): ResponseEntity<T> =
        respondWithResolvedEtag(
            request = request,
            response = response,
            cachePolicy = cachePolicy,
            surrogateKeys = surrogateKeys,
            etag = weakEtag,
            startedAtNanos = startedAtNanos,
            body = body,
        )

    private fun <T : Any> respondWithResolvedEtag(
        request: HttpServletRequest,
        response: HttpServletResponse,
        cachePolicy: PublicReadCachePolicy,
        surrogateKeys: Set<String>,
        etag: String,
        startedAtNanos: Long,
        body: T,
    ): ResponseEntity<T> {
        if (hasSensitiveResponseAuthHeaders(response)) {
            cacheHeaderWriter.applyPrivateNoStoreHeaders(response, varyOnCredentials = true)
            serverTimingWriter.appendOriginTiming(response, startedAtNanos, "private-no-store")
            return ResponseEntity.ok(body)
        }
        if (cachePolicy.varyOnCredentials && hasCredentialedRequestContext(request)) {
            return respondNoStore(
                response = response,
                cachePolicy =
                    PublicReadCachePolicy(
                        name = "${cachePolicy.name}-credentialed-no-store",
                        maxAgeSeconds = 0,
                        sharedMaxAgeSeconds = 0,
                        staleWhileRevalidateSeconds = 0,
                        noStore = true,
                        varyOnCredentials = true,
                    ),
                surrogateKeys = emptySet(),
                startedAtNanos = startedAtNanos,
                originDescription = "detail-credentialed",
                body = body,
            )
        }
        cacheHeaderWriter.applyPublicReadCacheHeaders(response, cachePolicy, surrogateKeys)
        if (!hasSensitiveResponseAuthHeaders(response)) {
            response.setHeader(HttpHeaders.ETAG, etag)
            if (etagSupport.isNotModified(request, etag)) {
                serverTimingWriter.appendMetric(response, "cache;desc=\"etag-304\"")
                serverTimingWriter.appendOriginTiming(response, startedAtNanos, "etag-304")
                response.status = HttpServletResponse.SC_NOT_MODIFIED
                return ResponseEntity.status(HttpStatus.NOT_MODIFIED).build<T>()
            }
        }
        serverTimingWriter.appendOriginTiming(response, startedAtNanos, "etag-200")
        return ResponseEntity.ok(body)
    }

    fun <T : Any> respondNoStore(
        response: HttpServletResponse,
        cachePolicy: PublicReadCachePolicy,
        surrogateKeys: Set<String>,
        startedAtNanos: Long,
        originDescription: String,
        body: T,
    ): ResponseEntity<T> {
        cacheHeaderWriter.applyPrivateNoStoreHeaders(response, cachePolicy.varyOnCredentials)
        response.setHeader("X-Cache-Policy", cachePolicy.name)
        cacheHeaderWriter.applySurrogateKeyHeaders(response, surrogateKeys)
        serverTimingWriter.appendMetric(response, "cache-policy;desc=\"${cachePolicy.name}\"")
        serverTimingWriter.appendOriginTiming(response, startedAtNanos, originDescription)
        return ResponseEntity.ok(body)
    }

    private fun hasSensitiveResponseAuthHeaders(response: HttpServletResponse): Boolean =
        response.containsHeader(HttpHeaders.AUTHORIZATION) || response.containsHeader(HttpHeaders.SET_COOKIE)

    private fun hasCredentialedRequestContext(request: HttpServletRequest): Boolean {
        if (!request.getHeader(HttpHeaders.AUTHORIZATION).isNullOrBlank()) {
            return true
        }
        val hasAuthCookie =
            request.cookies?.any { cookie ->
                cookie.name in AuthCookieNames.AUTHENTICATION_COOKIE_NAMES && cookie.value.isNotBlank()
            } == true
        if (hasAuthCookie) {
            return true
        }
        val authentication = SecurityContextHolder.getContext().authentication
        return authentication != null &&
            authentication.isAuthenticated &&
            authentication !is AnonymousAuthenticationToken
    }

    fun resolveSearchReadCachePolicy(keyword: String): PublicReadCachePolicy = searchCachePolicyResolver.resolve(keyword)

    fun buildFeedPageEtagSeed(
        source: String,
        page: Int,
        pageSize: Int,
        sort: PostSearchSortType1,
        kw: String = "",
        tag: String = "",
        data: PageDto<FeedPostDto>,
    ): String =
        etagSeedBuilder.buildFeedPageEtagSeed(
            source = source,
            page = page,
            pageSize = pageSize,
            sort = sort,
            kw = kw,
            tag = tag,
            data = data,
        )

    fun buildCursorFeedEtagSeed(
        source: String,
        pageSize: Int,
        sort: PostSearchSortType1,
        cursor: String?,
        tag: String = "",
        data: CursorFeedPageDto,
    ): String =
        etagSeedBuilder.buildCursorFeedEtagSeed(
            source = source,
            pageSize = pageSize,
            sort = sort,
            cursor = cursor,
            tag = tag,
            data = data,
        )

    fun buildTagsEtagSeed(tags: List<TagCountDto>): String = etagSeedBuilder.buildTagsEtagSeed(tags)

    fun buildRelatedAuthorEtagSeed(
        authorId: Long,
        excludePostId: Long?,
        limit: Int,
        posts: List<FeedPostDto>,
    ): String =
        etagSeedBuilder.buildRelatedAuthorEtagSeed(
            authorId = authorId,
            excludePostId = excludePostId,
            limit = limit,
            posts = posts,
        )

    fun buildBootstrapEtagSeed(
        pageSize: Int,
        sort: PostSearchSortType1,
        tag: String,
        data: PublicPostsBootstrapDto,
    ): String =
        etagSeedBuilder.buildBootstrapEtagSeed(
            pageSize = pageSize,
            sort = sort,
            tag = tag,
            data = data,
        )

    fun buildFeedPageWeakEtag(
        source: String,
        page: Int,
        pageSize: Int,
        sort: PostSearchSortType1,
        kw: String = "",
        tag: String = "",
        data: PageDto<FeedPostDto>,
    ): String =
        etagSeedBuilder.buildFeedPageWeakEtag(
            source = source,
            page = page,
            pageSize = pageSize,
            sort = sort,
            kw = kw,
            tag = tag,
            data = data,
        )

    fun buildSearchPageWeakEtag(
        source: String,
        page: Int,
        pageSize: Int,
        sort: PostSearchSortType1,
        kw: String = "",
        tag: String = "",
        series: String = "",
        data: PageDto<FeedPostDto>,
    ): String =
        etagSeedBuilder.buildSearchPageWeakEtag(
            source = source,
            page = page,
            pageSize = pageSize,
            sort = sort,
            kw = kw,
            tag = tag,
            series = series,
            data = data,
        )

    fun buildSearchFacetsWeakEtag(
        kw: String,
        tag: String,
        series: String,
        data: PublicSearchFacetsResBody,
    ): String = etagSeedBuilder.buildSearchFacetsWeakEtag(kw = kw, tag = tag, series = series, data = data)

    fun buildPostDtoPageWeakEtag(
        source: String,
        page: Int,
        pageSize: Int,
        sort: PostSearchSortType1,
        kw: String,
        data: PageDto<PostDto>,
    ): String =
        etagSeedBuilder.buildPostDtoPageWeakEtag(
            source = source,
            page = page,
            pageSize = pageSize,
            sort = sort,
            kw = kw,
            data = data,
        )

    fun buildCursorFeedWeakEtag(
        source: String,
        pageSize: Int,
        sort: PostSearchSortType1,
        cursor: String?,
        tag: String = "",
        data: CursorFeedPageDto,
    ): String =
        etagSeedBuilder.buildCursorFeedWeakEtag(
            source = source,
            pageSize = pageSize,
            sort = sort,
            cursor = cursor,
            tag = tag,
            data = data,
        )

    fun buildTagsWeakEtag(tags: List<TagCountDto>): String = etagSeedBuilder.buildTagsWeakEtag(tags)

    fun buildRelatedAuthorWeakEtag(
        authorId: Long,
        excludePostId: Long?,
        limit: Int,
        posts: List<FeedPostDto>,
    ): String =
        etagSeedBuilder.buildRelatedAuthorWeakEtag(
            authorId = authorId,
            excludePostId = excludePostId,
            limit = limit,
            posts = posts,
        )

    fun buildAdjacentWeakEtag(
        id: Long,
        data: AdjacentPostsDto,
    ): String = etagSeedBuilder.buildAdjacentWeakEtag(id, data)

    fun buildAdjacentEtagSeed(
        id: Long,
        data: AdjacentPostsDto,
    ): String = etagSeedBuilder.buildAdjacentEtagSeed(id, data)

    fun buildBootstrapWeakEtag(
        pageSize: Int,
        sort: PostSearchSortType1,
        tag: String,
        data: PublicPostsBootstrapDto,
    ): String =
        etagSeedBuilder.buildBootstrapWeakEtag(
            pageSize = pageSize,
            sort = sort,
            tag = tag,
            data = data,
        )

    fun buildSitemapWeakEtag(
        limit: Int,
        data: PublicSitemapPostsResBody,
    ): String = etagSeedBuilder.buildSitemapWeakEtag(limit, data)

    fun buildSitemapWeakEtag(
        limit: Int,
        cursor: String?,
        data: PublicSitemapPostsResBody,
    ): String = etagSeedBuilder.buildSitemapWeakEtag(limit = limit, cursor = cursor, data = data)

    fun buildSeriesArchiveWeakEtag(data: PublicSeriesArchiveListResBody): String = etagSeedBuilder.buildSeriesArchiveWeakEtag(data)

    fun buildWikilinkCatalogWeakEtag(data: PublicWikilinkCatalogResBody): String = etagSeedBuilder.buildWikilinkCatalogWeakEtag(data)

    fun buildBacklinksWeakEtag(
        id: Long,
        data: PublicPostBacklinksResBody,
    ): String = etagSeedBuilder.buildBacklinksWeakEtag(id, data)

    fun buildSeriesWeakEtag(
        id: Long,
        data: com.back.boundedContexts.post.dto.PublicPostSeriesResBody,
    ): String = etagSeedBuilder.buildSeriesWeakEtag(id, data)

    fun buildPostDetailWeakEtag(detail: PostWithContentDto): String = etagSeedBuilder.buildPostDetailWeakEtag(detail)
}
