package com.back.boundedContexts.post.adapter.web

import com.back.boundedContexts.post.application.port.input.PostPublicReadQueryUseCase
import com.back.boundedContexts.post.application.support.PostCacheTags
import com.back.boundedContexts.post.dto.AdjacentPostsDto
import com.back.boundedContexts.post.dto.CursorFeedPageDto
import com.back.boundedContexts.post.dto.FeedPostDto
import com.back.boundedContexts.post.dto.PostDto
import com.back.boundedContexts.post.dto.PostSlugResolution
import com.back.boundedContexts.post.dto.PostWithContentDto
import com.back.boundedContexts.post.dto.PublicPostBacklinksResBody
import com.back.boundedContexts.post.dto.PublicPostSeriesResBody
import com.back.boundedContexts.post.dto.PublicPostsBootstrapDto
import com.back.boundedContexts.post.dto.PublicSearchFacetsResBody
import com.back.boundedContexts.post.dto.PublicSeriesArchiveListResBody
import com.back.boundedContexts.post.dto.PublicSitemapPostsResBody
import com.back.boundedContexts.post.dto.PublicWikilinkCatalogResBody
import com.back.boundedContexts.post.dto.TagCountDto
import com.back.global.exception.application.AppException
import com.back.global.exception.application.ErrorCode
import com.back.standard.dto.page.PageDto
import com.back.standard.dto.post.type1.PostSearchSortType1
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import jakarta.validation.constraints.Min
import jakarta.validation.constraints.Positive
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.*

internal fun postExploreCursorSurrogateKeys(normalizedTag: String): Set<String> =
    buildSet {
        add(PostCacheTags.LIST)
        add(PostCacheTags.EXPLORE)
        add(PostCacheTags.EXPLORE_CURSOR)
        if (normalizedTag.isNotBlank()) {
            add(PostCacheTags.byTag(normalizedTag))
        }
    }

@RestController
@RequestMapping("/post/api/v1/posts")
class ApiV1PostPublicReadController(
    private val postPublicReadQueryUseCase: PostPublicReadQueryUseCase,
    private val postPublicReadResponseFactory: PostPublicReadResponseFactory,
    private val postSearchIntentResolver: PostSearchIntentResolver,
) {
    @GetMapping("/feed")
    fun getFeed(
        request: HttpServletRequest,
        response: HttpServletResponse,
        @RequestParam(defaultValue = "1") page: Int,
        @RequestParam(defaultValue = "30") pageSize: Int,
        @RequestParam(defaultValue = "CREATED_AT") sort: PostSearchSortType1,
    ): ResponseEntity<PageDto<FeedPostDto>> {
        val startedAtNanos = System.nanoTime()
        val validPage = normalizePublicPage(page)
        val validPageSize = pageSize.coerceIn(1, 30)
        val data = postPublicReadQueryUseCase.getPublicFeed(validPage, validPageSize, sort)
        val weakEtag = postPublicReadResponseFactory.buildFeedPageWeakEtag("feed", validPage, validPageSize, sort, data = data)
        return postPublicReadResponseFactory.respondWithWeakEtag(
            request = request,
            response = response,
            cachePolicy = PostPublicReadCachePolicies.FEED,
            surrogateKeys = setOf(PostCacheTags.LIST, PostCacheTags.FEED),
            weakEtag = weakEtag,
            startedAtNanos = startedAtNanos,
            body = data,
        )
    }

    @GetMapping("/feed/cursor")
    fun getFeedByCursor(
        request: HttpServletRequest,
        response: HttpServletResponse,
        @RequestParam(required = false) cursor: String?,
        @RequestParam(defaultValue = "30") pageSize: Int,
        @RequestParam(defaultValue = "CREATED_AT") sort: PostSearchSortType1,
    ): ResponseEntity<CursorFeedPageDto> {
        val startedAtNanos = System.nanoTime()
        val validPageSize = pageSize.coerceIn(1, 30)
        val validSort = sort.normalizeForCursor()
        val data = postPublicReadQueryUseCase.getPublicFeedByCursor(cursor, validPageSize, validSort)
        val weakEtag = postPublicReadResponseFactory.buildCursorFeedWeakEtag("feed-cursor", validPageSize, validSort, cursor, data = data)
        return postPublicReadResponseFactory.respondWithWeakEtag(
            request = request,
            response = response,
            cachePolicy = PostPublicReadCachePolicies.FEED_CURSOR,
            surrogateKeys = setOf(PostCacheTags.LIST, PostCacheTags.FEED, PostCacheTags.FEED_CURSOR),
            weakEtag = weakEtag,
            startedAtNanos = startedAtNanos,
            body = data,
        )
    }

    @GetMapping("/explore")
    fun explore(
        request: HttpServletRequest,
        response: HttpServletResponse,
        @RequestParam(defaultValue = "1") page: Int,
        @RequestParam(defaultValue = "30") pageSize: Int,
        @RequestParam(defaultValue = "") kw: String,
        @RequestParam(defaultValue = "") tag: String,
        @RequestParam(defaultValue = "CREATED_AT") sort: PostSearchSortType1,
    ): ResponseEntity<PageDto<FeedPostDto>> {
        val startedAtNanos = System.nanoTime()
        val validPage = normalizePublicPage(page)
        val validPageSize = pageSize.coerceIn(1, 30)
        val searchIntent = postSearchIntentResolver.resolve(kw, tag)
        val normalizedKw = searchIntent.keyword
        val normalizedTag = searchIntent.tag
        val data = postPublicReadQueryUseCase.getPublicExplore(validPage, validPageSize, normalizedKw, normalizedTag, sort)
        val weakEtag =
            postPublicReadResponseFactory.buildFeedPageWeakEtag(
                "explore",
                validPage,
                validPageSize,
                sort,
                normalizedKw,
                normalizedTag,
                data,
            )
        return postPublicReadResponseFactory.respondWithWeakEtag(
            request = request,
            response = response,
            cachePolicy = PostPublicReadCachePolicies.EXPLORE,
            surrogateKeys =
                buildSet {
                    add(PostCacheTags.LIST)
                    add(PostCacheTags.EXPLORE)
                    if (normalizedTag.isNotBlank()) {
                        add(PostCacheTags.byTag(normalizedTag))
                    }
                },
            weakEtag = weakEtag,
            startedAtNanos = startedAtNanos,
            body = data,
        )
    }

    @GetMapping("/explore/cursor")
    fun exploreByCursor(
        request: HttpServletRequest,
        response: HttpServletResponse,
        @RequestParam(required = false) cursor: String?,
        @RequestParam(defaultValue = "30") pageSize: Int,
        @RequestParam(defaultValue = "") tag: String,
        @RequestParam(defaultValue = "CREATED_AT") sort: PostSearchSortType1,
    ): ResponseEntity<CursorFeedPageDto> {
        val startedAtNanos = System.nanoTime()
        val validPageSize = pageSize.coerceIn(1, 30)
        val normalizedTag = postSearchIntentResolver.normalizeTag(tag)
        val validSort = sort.normalizeForCursor()
        val data = postPublicReadQueryUseCase.getPublicExploreByCursor(cursor, validPageSize, normalizedTag, validSort)
        val weakEtag =
            postPublicReadResponseFactory.buildCursorFeedWeakEtag("explore-cursor", validPageSize, validSort, cursor, normalizedTag, data)
        return postPublicReadResponseFactory.respondWithWeakEtag(
            request = request,
            response = response,
            cachePolicy = PostPublicReadCachePolicies.EXPLORE_CURSOR,
            surrogateKeys = postExploreCursorSurrogateKeys(normalizedTag),
            weakEtag = weakEtag,
            startedAtNanos = startedAtNanos,
            body = data,
        )
    }

    @GetMapping("/related/author")
    fun getRelatedByAuthor(
        request: HttpServletRequest,
        response: HttpServletResponse,
        @RequestParam @Positive authorId: Long,
        @RequestParam(required = false) excludePostId: Long?,
        @RequestParam(defaultValue = "4") @Min(1) limit: Int,
    ): ResponseEntity<List<FeedPostDto>> {
        val startedAtNanos = System.nanoTime()
        val safeLimit = limit.coerceIn(1, MAX_RELATED_AUTHOR_LIMIT)
        val safeExcludePostId = excludePostId?.takeIf { it > 0L }
        val data =
            postPublicReadQueryUseCase.getPublicRelatedByAuthor(
                authorId = authorId,
                excludePostId = safeExcludePostId,
                limit = safeLimit,
            )
        val weakEtag = postPublicReadResponseFactory.buildRelatedAuthorWeakEtag(authorId, safeExcludePostId, safeLimit, data)
        return postPublicReadResponseFactory.respondWithWeakEtag(
            request = request,
            response = response,
            cachePolicy = PostPublicReadCachePolicies.RELATED_AUTHOR,
            surrogateKeys = setOf(PostCacheTags.LIST, PostCacheTags.DETAIL),
            weakEtag = weakEtag,
            startedAtNanos = startedAtNanos,
            body = data,
        )
    }

    @GetMapping("/search")
    fun search(
        request: HttpServletRequest,
        response: HttpServletResponse,
        @RequestParam(defaultValue = "1") page: Int,
        @RequestParam(defaultValue = "30") pageSize: Int,
        @RequestParam(defaultValue = "") kw: String,
        @RequestParam(defaultValue = "") tag: String,
        @RequestParam(defaultValue = "") series: String,
        @RequestParam(defaultValue = "CREATED_AT") sort: PostSearchSortType1,
    ): ResponseEntity<PageDto<FeedPostDto>> {
        val startedAtNanos = System.nanoTime()
        val validPage = normalizePublicPage(page)
        val validPageSize = pageSize.coerceIn(1, 30)
        val searchIntent = postSearchIntentResolver.resolve(kw, tag)
        val normalizedKw = searchIntent.keyword
        val normalizedTag = searchIntent.tag
        val normalizedSeries = series.trim()
        val data =
            if (normalizedTag.isBlank() && normalizedSeries.isBlank()) {
                postPublicReadQueryUseCase.getPublicSearch(validPage, validPageSize, normalizedKw, sort)
            } else {
                postPublicReadQueryUseCase.getPublicSearch(
                    validPage,
                    validPageSize,
                    normalizedKw,
                    normalizedTag,
                    normalizedSeries,
                    sort,
                )
            }
        val searchPolicy = postPublicReadResponseFactory.resolveSearchReadCachePolicy(normalizedKw)
        val surrogateKeys =
            buildSet {
                add(PostCacheTags.SEARCH)
                if (normalizedTag.isNotBlank()) add(PostCacheTags.byTag(normalizedTag))
                if (normalizedSeries.isNotBlank()) add(PostCacheTags.SERIES)
            }
        if (searchPolicy.noStore) {
            return postPublicReadResponseFactory.respondNoStore(
                response = response,
                cachePolicy = searchPolicy,
                surrogateKeys = surrogateKeys,
                startedAtNanos = startedAtNanos,
                originDescription = "search-no-store",
                body = data,
            )
        }
        val sourceLabel =
            when {
                normalizedTag.isNotBlank() && normalizedSeries.isNotBlank() -> "search-faceted"
                normalizedTag.isNotBlank() -> "search-tag-intent"
                normalizedSeries.isNotBlank() -> "search-series"
                else -> "search"
            }
        val weakEtag =
            if (normalizedSeries.isBlank()) {
                postPublicReadResponseFactory.buildFeedPageWeakEtag(
                    sourceLabel,
                    validPage,
                    validPageSize,
                    sort,
                    normalizedKw,
                    normalizedTag,
                    data,
                )
            } else {
                postPublicReadResponseFactory.buildSearchPageWeakEtag(
                    sourceLabel,
                    validPage,
                    validPageSize,
                    sort,
                    normalizedKw,
                    normalizedTag,
                    normalizedSeries,
                    data,
                )
            }
        return postPublicReadResponseFactory.respondWithWeakEtag(
            request = request,
            response = response,
            cachePolicy = searchPolicy,
            surrogateKeys = surrogateKeys,
            weakEtag = weakEtag,
            startedAtNanos = startedAtNanos,
            body = data,
        )
    }

    @GetMapping("/search/facets")
    fun searchFacets(
        request: HttpServletRequest,
        response: HttpServletResponse,
        @RequestParam(defaultValue = "") kw: String,
        @RequestParam(defaultValue = "") tag: String,
        @RequestParam(defaultValue = "") series: String,
    ): ResponseEntity<PublicSearchFacetsResBody> {
        val startedAtNanos = System.nanoTime()
        val searchIntent = postSearchIntentResolver.resolve(kw, tag)
        val normalizedKw = searchIntent.keyword
        val normalizedTag = searchIntent.tag
        val normalizedSeries = series.trim()
        val data = postPublicReadQueryUseCase.getPublicSearchFacets(normalizedKw, normalizedTag, normalizedSeries)
        val searchPolicy = postPublicReadResponseFactory.resolveSearchReadCachePolicy(normalizedKw)
        val surrogateKeys =
            buildSet {
                add(PostCacheTags.SEARCH)
                add(PostCacheTags.TAGS)
                if (normalizedTag.isNotBlank()) add(PostCacheTags.byTag(normalizedTag))
                if (normalizedSeries.isNotBlank()) add(PostCacheTags.SERIES)
            }
        if (searchPolicy.noStore) {
            return postPublicReadResponseFactory.respondNoStore(
                response = response,
                cachePolicy = searchPolicy,
                surrogateKeys = surrogateKeys,
                startedAtNanos = startedAtNanos,
                originDescription = "search-facets-no-store",
                body = data,
            )
        }
        val weakEtag =
            postPublicReadResponseFactory.buildSearchFacetsWeakEtag(
                kw = normalizedKw,
                tag = normalizedTag,
                series = normalizedSeries,
                data = data,
            )
        return postPublicReadResponseFactory.respondWithWeakEtag(
            request = request,
            response = response,
            cachePolicy = searchPolicy,
            surrogateKeys = surrogateKeys,
            weakEtag = weakEtag,
            startedAtNanos = startedAtNanos,
            body = data,
        )
    }

    @GetMapping("/series")
    fun getSeriesArchive(
        request: HttpServletRequest,
        response: HttpServletResponse,
    ): ResponseEntity<PublicSeriesArchiveListResBody> {
        val startedAtNanos = System.nanoTime()
        val data = postPublicReadQueryUseCase.getPublicSeriesArchive()
        val weakEtag = postPublicReadResponseFactory.buildSeriesArchiveWeakEtag(data)
        return postPublicReadResponseFactory.respondWithWeakEtag(
            request = request,
            response = response,
            cachePolicy = PostPublicReadCachePolicies.SERIES,
            surrogateKeys = setOf(PostCacheTags.LIST, PostCacheTags.SERIES),
            weakEtag = weakEtag,
            startedAtNanos = startedAtNanos,
            body = data,
        )
    }

    @GetMapping("/tags")
    fun getTags(
        request: HttpServletRequest,
        response: HttpServletResponse,
    ): ResponseEntity<List<TagCountDto>> {
        val startedAtNanos = System.nanoTime()
        val data = postPublicReadQueryUseCase.getPublicTagCounts()
        val weakEtag = postPublicReadResponseFactory.buildTagsWeakEtag(data)
        return postPublicReadResponseFactory.respondWithWeakEtag(
            request = request,
            response = response,
            cachePolicy = PostPublicReadCachePolicies.TAGS,
            surrogateKeys = setOf(PostCacheTags.TAGS),
            weakEtag = weakEtag,
            startedAtNanos = startedAtNanos,
            body = data,
        )
    }

    /**
     * 참조 구현: TryGhost/Ghost (MIT) & payloadcms/payload (MIT) — 공개 경량 Sitemap 엔드포인트
     */
    @GetMapping("/sitemap")
    fun getSitemap(
        request: HttpServletRequest,
        response: HttpServletResponse,
        @RequestParam(defaultValue = "$MAX_SITEMAP_LIMIT") limit: Int,
        @RequestParam(required = false) cursor: String? = null,
    ): ResponseEntity<PublicSitemapPostsResBody> {
        val startedAtNanos = System.nanoTime()
        val validLimit = limit.coerceIn(1, MAX_SITEMAP_LIMIT)
        val data =
            if (cursor.isNullOrBlank()) {
                postPublicReadQueryUseCase.getPublicSitemap(validLimit)
            } else {
                postPublicReadQueryUseCase.getPublicSitemap(validLimit, cursor)
            }
        val weakEtag =
            if (cursor.isNullOrBlank()) {
                postPublicReadResponseFactory.buildSitemapWeakEtag(validLimit, data)
            } else {
                postPublicReadResponseFactory.buildSitemapWeakEtag(validLimit, cursor, data)
            }
        return postPublicReadResponseFactory.respondWithWeakEtag(
            request = request,
            response = response,
            cachePolicy = PostPublicReadCachePolicies.SITEMAP,
            surrogateKeys = setOf(PostCacheTags.LIST, PostCacheTags.SITEMAP),
            weakEtag = weakEtag,
            startedAtNanos = startedAtNanos,
            body = data,
        )
    }

    @GetMapping("/wikilink-catalog")
    fun getWikilinkCatalog(
        request: HttpServletRequest,
        response: HttpServletResponse,
    ): ResponseEntity<PublicWikilinkCatalogResBody> {
        val startedAtNanos = System.nanoTime()
        val data = postPublicReadQueryUseCase.getPublicWikilinkCatalog()
        val weakEtag = postPublicReadResponseFactory.buildWikilinkCatalogWeakEtag(data)
        return postPublicReadResponseFactory.respondWithWeakEtag(
            request = request,
            response = response,
            cachePolicy = PostPublicReadCachePolicies.WIKILINK_CATALOG,
            surrogateKeys = setOf(PostCacheTags.LIST, PostCacheTags.SITEMAP),
            weakEtag = weakEtag,
            startedAtNanos = startedAtNanos,
            body = data,
        )
    }

    @GetMapping("/bootstrap")
    fun getBootstrap(
        request: HttpServletRequest,
        response: HttpServletResponse,
        @RequestParam(defaultValue = "") tag: String,
        @RequestParam(defaultValue = "24") pageSize: Int,
        @RequestParam(defaultValue = "CREATED_AT") sort: PostSearchSortType1,
    ): ResponseEntity<PublicPostsBootstrapDto> {
        val startedAtNanos = System.nanoTime()
        val normalizedTag = postSearchIntentResolver.normalizeTag(tag)
        val validPageSize = pageSize.coerceIn(1, 30)
        val validSort = sort.normalizeForCursor()
        val data = postPublicReadQueryUseCase.getPublicBootstrap(normalizedTag, validPageSize, validSort)
        val weakEtag =
            postPublicReadResponseFactory.buildBootstrapWeakEtag(
                pageSize = validPageSize,
                sort = validSort,
                tag = normalizedTag,
                data = data,
            )

        return postPublicReadResponseFactory.respondWithWeakEtag(
            request = request,
            response = response,
            cachePolicy = PostPublicReadCachePolicies.BOOTSTRAP,
            surrogateKeys =
                buildSet {
                    add(PostCacheTags.LIST)
                    add(PostCacheTags.FEED_CURSOR)
                    add(PostCacheTags.TAGS)
                    if (normalizedTag.isBlank()) {
                        add(PostCacheTags.FEED)
                    } else {
                        add(PostCacheTags.EXPLORE)
                        add(PostCacheTags.EXPLORE_CURSOR)
                        add(PostCacheTags.byTag(normalizedTag))
                    }
                },
            weakEtag = weakEtag,
            startedAtNanos = startedAtNanos,
            body = data,
        )
    }

    @GetMapping
    fun getItems(
        request: HttpServletRequest,
        response: HttpServletResponse,
        @RequestParam(defaultValue = "1") page: Int,
        @RequestParam(defaultValue = "30") pageSize: Int,
        @RequestParam(defaultValue = "") kw: String,
        @RequestParam(defaultValue = "CREATED_AT") sort: PostSearchSortType1,
    ): ResponseEntity<PageDto<PostDto>> {
        val startedAtNanos = System.nanoTime()
        val validPage = normalizePublicPage(page)
        val validPageSize = pageSize.coerceIn(1, 30)
        val normalizedKw = postSearchIntentResolver.normalizeKeyword(kw)
        val data = postPublicReadQueryUseCase.getPublicItems(validPage, validPageSize, normalizedKw, sort)
        val surrogateKeys =
            if (normalizedKw.isBlank()) {
                setOf(PostCacheTags.LIST, PostCacheTags.FEED)
            } else {
                setOf(PostCacheTags.LIST, PostCacheTags.SEARCH)
            }
        val cachePolicy =
            if (normalizedKw.isBlank()) {
                PostPublicReadCachePolicies.FEED
            } else {
                postPublicReadResponseFactory.resolveSearchReadCachePolicy(normalizedKw)
            }
        if (cachePolicy.noStore) {
            return postPublicReadResponseFactory.respondNoStore(
                response = response,
                cachePolicy = cachePolicy,
                surrogateKeys = surrogateKeys,
                startedAtNanos = startedAtNanos,
                originDescription = "items-no-store",
                body = data,
            )
        }
        val weakEtag =
            postPublicReadResponseFactory.buildPostDtoPageWeakEtag(
                source = "items",
                page = validPage,
                pageSize = validPageSize,
                sort = sort,
                kw = normalizedKw,
                data = data,
            )
        return postPublicReadResponseFactory.respondWithWeakEtag(
            request = request,
            response = response,
            cachePolicy = cachePolicy,
            surrogateKeys = surrogateKeys,
            weakEtag = weakEtag,
            startedAtNanos = startedAtNanos,
            body = data,
        )
    }

    @GetMapping("/{id}")
    fun getItem(
        request: HttpServletRequest,
        response: HttpServletResponse,
        @PathVariable @Positive id: Long,
    ): ResponseEntity<PostWithContentDto> {
        val startedAtNanos = System.nanoTime()
        val data = postPublicReadQueryUseCase.getPublicPostDetail(id)
        return respondPublicPostDetail(request, response, startedAtNanos, data)
    }

    @GetMapping("/slug/{slug}")
    fun getItemBySlug(
        request: HttpServletRequest,
        response: HttpServletResponse,
        @PathVariable slug: String,
    ): ResponseEntity<PostWithContentDto> {
        val startedAtNanos = System.nanoTime()
        return when (val resolution = postPublicReadQueryUseCase.resolvePublicPostSlug(slug)) {
            is PostSlugResolution.Found -> {
                val data = postPublicReadQueryUseCase.getPublicPostDetail(resolution.postId)
                respondPublicPostDetail(request, response, startedAtNanos, data)
            }
            is PostSlugResolution.Redirect ->
                postPublicReadResponseFactory.respondSlugRedirect(
                    request = request,
                    response = response,
                    targetSlug = resolution.targetSlug,
                    startedAtNanos = startedAtNanos,
                )
            PostSlugResolution.NotFound -> throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
        }
    }

    private fun respondPublicPostDetail(
        request: HttpServletRequest,
        response: HttpServletResponse,
        startedAtNanos: Long,
        data: PostWithContentDto,
    ): ResponseEntity<PostWithContentDto> =
        postPublicReadResponseFactory.respondWithWeakEtag(
            request = request,
            response = response,
            cachePolicy = PostPublicReadCachePolicies.DETAIL,
            surrogateKeys = setOf(PostCacheTags.DETAIL, PostCacheTags.byPostId(data.id)),
            weakEtag = postPublicReadResponseFactory.buildPostDetailWeakEtag(data),
            startedAtNanos = startedAtNanos,
            body = data,
        )

    @GetMapping("/{id}/series")
    fun getSeries(
        request: HttpServletRequest,
        response: HttpServletResponse,
        @PathVariable @Positive id: Long,
    ): ResponseEntity<PublicPostSeriesResBody> {
        val startedAtNanos = System.nanoTime()
        val data = postPublicReadQueryUseCase.getPostSeries(id)
        val weakEtag = postPublicReadResponseFactory.buildSeriesWeakEtag(id, data)
        return postPublicReadResponseFactory.respondWithWeakEtag(
            request = request,
            response = response,
            cachePolicy = PostPublicReadCachePolicies.SERIES,
            surrogateKeys = setOf(PostCacheTags.LIST, PostCacheTags.DETAIL),
            weakEtag = weakEtag,
            startedAtNanos = startedAtNanos,
            body = data,
        )
    }

    @GetMapping("/{id}/adjacent")
    fun getAdjacent(
        request: HttpServletRequest,
        response: HttpServletResponse,
        @PathVariable @Positive id: Long,
    ): ResponseEntity<AdjacentPostsDto> {
        val startedAtNanos = System.nanoTime()
        val data = postPublicReadQueryUseCase.getAdjacentPosts(id)
        val weakEtag = postPublicReadResponseFactory.buildAdjacentWeakEtag(id, data)
        return postPublicReadResponseFactory.respondWithWeakEtag(
            request = request,
            response = response,
            cachePolicy = PostPublicReadCachePolicies.ADJACENT,
            surrogateKeys = setOf(PostCacheTags.LIST, PostCacheTags.DETAIL),
            weakEtag = weakEtag,
            startedAtNanos = startedAtNanos,
            body = data,
        )
    }

    @GetMapping("/{id}/backlinks")
    fun getBacklinks(
        request: HttpServletRequest,
        response: HttpServletResponse,
        @PathVariable @Positive id: Long,
    ): ResponseEntity<PublicPostBacklinksResBody> {
        val startedAtNanos = System.nanoTime()
        val data = postPublicReadQueryUseCase.getPublicBacklinks(id)
        val weakEtag = postPublicReadResponseFactory.buildBacklinksWeakEtag(id, data)
        return postPublicReadResponseFactory.respondWithWeakEtag(
            request = request,
            response = response,
            cachePolicy = PostPublicReadCachePolicies.BACKLINKS,
            surrogateKeys = setOf(PostCacheTags.LIST, PostCacheTags.DETAIL, PostCacheTags.byPostId(id)),
            weakEtag = weakEtag,
            startedAtNanos = startedAtNanos,
            body = data,
        )
    }

    private fun normalizePublicPage(page: Int): Int = page.coerceIn(1, MAX_PUBLIC_PAGE)

    companion object {
        private const val MAX_PUBLIC_PAGE = 200
        private const val MAX_RELATED_AUTHOR_LIMIT = 12
        private const val MAX_SITEMAP_LIMIT = 10_000
    }
}
