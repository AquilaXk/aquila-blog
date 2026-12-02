package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.post.application.port.input.PostPublicReadQueryUseCase
import com.back.boundedContexts.post.application.port.input.PostUseCase
import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.dto.AdjacentPostsDto
import com.back.boundedContexts.post.dto.CachedPublicPostSeries
import com.back.boundedContexts.post.dto.CursorFeedPageDto
import com.back.boundedContexts.post.dto.FeedPostDto
import com.back.boundedContexts.post.dto.FeedPostDtoMappingFailureType
import com.back.boundedContexts.post.dto.PostDto
import com.back.boundedContexts.post.dto.PostWithContentDto
import com.back.boundedContexts.post.dto.PublicBacklinkCandidateProjection
import com.back.boundedContexts.post.dto.PublicPostBacklinkItemDto
import com.back.boundedContexts.post.dto.PublicPostBacklinksResBody
import com.back.boundedContexts.post.dto.PublicPostDetailContentCacheDto
import com.back.boundedContexts.post.dto.PublicPostDetailMetaCacheDto
import com.back.boundedContexts.post.dto.PublicPostDetailSnapshotCacheDto
import com.back.boundedContexts.post.dto.PublicPostSeriesResBody
import com.back.boundedContexts.post.dto.PublicPostsBootstrapDto
import com.back.boundedContexts.post.dto.PublicSearchFacetsResBody
import com.back.boundedContexts.post.dto.PublicSeriesArchiveGroupDto
import com.back.boundedContexts.post.dto.PublicSeriesArchiveItemDto
import com.back.boundedContexts.post.dto.PublicSeriesArchiveListResBody
import com.back.boundedContexts.post.dto.PublicSeriesArchiveRowProjection
import com.back.boundedContexts.post.dto.PublicSitemapPostsResBody
import com.back.boundedContexts.post.dto.PublicWikilinkCatalogResBody
import com.back.boundedContexts.post.dto.TagCountDto
import com.back.global.exception.application.AppException
import com.back.global.exception.application.ErrorCode
import com.back.standard.dto.page.PageDto
import com.back.standard.dto.page.PagedResult
import com.back.standard.dto.post.type1.PostSearchSortType1
import io.micrometer.core.instrument.MeterRegistry
import io.micrometer.core.instrument.Tag
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.ObjectProvider
import org.springframework.beans.factory.annotation.Value
import org.springframework.cache.Cache
import org.springframework.cache.CacheManager
import org.springframework.cache.annotation.Cacheable
import org.springframework.stereotype.Service
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.TransactionDefinition
import org.springframework.transaction.support.TransactionTemplate
import java.security.MessageDigest
import java.time.Clock
import java.time.Instant
import java.util.HexFormat
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.max

@Service
class PostPublicReadQueryService(
    private val postUseCase: PostUseCase,
    private val postReadBulkheadService: PostReadBulkheadService,
    private val cacheManager: CacheManager,
    private val meterRegistry: MeterRegistry? = null,
    @Value("\${custom.post.read.cursor-signing-secret:}") cursorSigningSecret: String,
    @Value("\${custom.post.read.cursor-signing-key-version:}") cursorSigningKeyVersion: String,
    @Value("\${custom.post.read.cursor-previous-signing-secret:}") cursorPreviousSigningSecret: String,
    @Value("\${custom.post.read.cursor-previous-signing-key-version:}") cursorPreviousSigningKeyVersion: String,
    @Value("\${custom.post.read.cursor-previous-expires-at-epoch-seconds:}") cursorPreviousExpiresAtEpochSeconds: String,
    @Value("\${custom.post.read.detail-content-cache-max-chars:120000}") detailContentCacheMaxChars: Int,
    @Value("\${custom.post.read.detail-snapshot-cache-max-chars:180000}") detailSnapshotCacheMaxChars: Int,
    clock: Clock,
    private val selfProvider: ObjectProvider<PostPublicReadQueryUseCase>? = null,
    private val transactionManager: PlatformTransactionManager? = null,
) : PostPublicReadQueryUseCase {
    private val logger = LoggerFactory.getLogger(PostPublicReadQueryService::class.java)
    private val cursorCodec =
        PostPublicCursorCodec(
            cursorSigningSecret = cursorSigningSecret,
            cursorSigningKeyVersion = cursorSigningKeyVersion,
            cursorPreviousSigningSecret = cursorPreviousSigningSecret,
            cursorPreviousSigningKeyVersion = cursorPreviousSigningKeyVersion,
            cursorPreviousExpiresAtEpochSeconds = cursorPreviousExpiresAtEpochSeconds,
            clock = clock,
        )
    private val detailContentCacheLimit = detailContentCacheMaxChars.coerceAtLeast(2_048)
    private val detailSnapshotCacheLimit = detailSnapshotCacheMaxChars.coerceAtLeast(detailContentCacheLimit)
    private val detailCacheLockRegistry = ConcurrentHashMap<Long, DetailCacheLock>()
    private val cachePayloadMaxBytes = ConcurrentHashMap<String, AtomicLong>()

    @Cacheable(
        cacheNames = [PostQueryCacheNames.FEED],
        key = "'page=' + #page + ':size=' + #pageSize + ':sort=' + #sort.name()",
        sync = true,
    )
    override fun getPublicFeed(
        page: Int,
        pageSize: Int,
        sort: PostSearchSortType1,
    ): PageDto<FeedPostDto> =
        runReadQuery("feed", "page=$page size=$pageSize sort=${sort.name}") {
            postReadBulkheadService.withFeedPermit {
                executeReadOnlyTransaction {
                    toFeedPostDtoPage(
                        postUseCase.findPagedByKw("", sort, page, pageSize),
                    )
                }
            }
        }

    @Cacheable(
        cacheNames = [PostQueryCacheNames.FEED_CURSOR_FIRST],
        key = "'size=' + #pageSize + ':sort=' + #sort.name()",
        condition =
            "T(com.back.boundedContexts.post.application.service.PostPublicReadQueryService)" +
                ".isFirstCursorRequest(#cursor)",
        sync = true,
    )
    override fun getPublicFeedByCursor(
        cursor: String?,
        pageSize: Int,
        sort: PostSearchSortType1,
    ): CursorFeedPageDto =
        runReadQuery(
            "feed-cursor",
            "pageSize=$pageSize sort=${sort.name} cursorPresent=${!cursor.isNullOrBlank()}",
        ) {
            postReadBulkheadService.withFeedPermit {
                val safeSort = cursorCodec.requireCursorSort(sort)
                val safePageSize = pageSize.coerceIn(1, MAX_CURSOR_PAGE_SIZE)
                val parsedCursor = cursorCodec.parseCursor(cursor, safeSort)
                executeReadOnlyTransaction {
                    val rows =
                        postUseCase.findPublicByCursor(
                            cursorSortValue = parsedCursor?.sortValue,
                            cursorId = parsedCursor?.id,
                            limit = safePageSize + 2,
                            sort = safeSort,
                        )
                    toCursorFeedPageDto(rows, safePageSize, safeSort)
                }
            }
        }

    @Cacheable(
        cacheNames = [PostQueryCacheNames.EXPLORE],
        key =
            "'page=' + #page + ':size=' + #pageSize + ':sort=' + #sort.name()" +
                " + ':kw=' + T(com.back.boundedContexts.post.application.service.PostPublicReadQueryService).toCacheKeyToken(#kw)" +
                " + ':tag=' + T(com.back.boundedContexts.post.application.service.PostPublicReadQueryService).toCacheKeyToken(#tag)",
        condition =
            "!T(com.back.boundedContexts.post.application.service.PostPublicReadQueryService)" +
                ".shouldBypassExploreCache(#page, #kw, #tag)",
        sync = true,
    )
    override fun getPublicExplore(
        page: Int,
        pageSize: Int,
        kw: String,
        tag: String,
        sort: PostSearchSortType1,
    ): PageDto<FeedPostDto> =
        runReadQuery(
            "explore",
            "page=$page size=$pageSize sort=${sort.name} kw=${kw.trim().take(80)} tag=${tag.trim().take(80)}",
        ) {
            val normalizedKw = kw.trim()
            val normalizedTag = tag.trim()
            val preloadedTagCounts =
                if (normalizedTag.isBlank() && normalizedKw.isBlank() && sort.isCreatedAtDesc) {
                    resolveCachedPublicTagCounts()
                } else {
                    null
                }
            postReadBulkheadService.withExplorePermit {
                executeReadOnlyTransaction {
                    val postPage =
                        if (normalizedTag.isBlank()) {
                            if (normalizedKw.isBlank() && sort.isCreatedAtDesc) {
                                postUseCase.findRecommendedExplorePage(page, pageSize, preloadedTagCounts)
                            } else {
                                postUseCase.findPagedByKw(normalizedKw, sort, page, pageSize)
                            }
                        } else {
                            postUseCase.findPagedByKwAndTag(normalizedKw, normalizedTag, sort, page, pageSize)
                        }
                    toFeedPostDtoPage(postPage)
                }
            }
        }

    @Cacheable(
        cacheNames = [PostQueryCacheNames.EXPLORE_CURSOR_FIRST],
        key =
            "'size=' + #pageSize + ':sort=' + #sort.name()" +
                " + ':tag=' + T(com.back.boundedContexts.post.application.service.PostPublicReadQueryService).toCacheKeyToken(#tag)",
        condition =
            "T(com.back.boundedContexts.post.application.service.PostPublicReadQueryService)" +
                ".isFirstCursorRequest(#cursor) && #tag.trim().length() > 0",
        sync = true,
    )
    override fun getPublicExploreByCursor(
        cursor: String?,
        pageSize: Int,
        tag: String,
        sort: PostSearchSortType1,
    ): CursorFeedPageDto =
        runReadQuery(
            "explore-cursor",
            "pageSize=$pageSize sort=${sort.name} tag=${tag.take(80)} cursorPresent=${!cursor.isNullOrBlank()}",
        ) {
            postReadBulkheadService.withExplorePermit {
                val safeSort = cursorCodec.requireCursorSort(sort)
                val safePageSize = pageSize.coerceIn(1, MAX_CURSOR_PAGE_SIZE)
                val normalizedTag = tag.trim()
                if (normalizedTag.isBlank()) {
                    throw AppException(ErrorCode.BAD_REQUEST, "태그 커서 탐색에는 tag 파라미터가 필요합니다.")
                }
                val parsedCursor = cursorCodec.parseCursor(cursor, safeSort)
                executeReadOnlyTransaction {
                    val rows =
                        postUseCase.findPublicByTagCursor(
                            tag = normalizedTag,
                            cursorSortValue = parsedCursor?.sortValue,
                            cursorId = parsedCursor?.id,
                            limit = safePageSize + 2,
                            sort = safeSort,
                        )
                    toCursorFeedPageDto(rows, safePageSize, safeSort)
                }
            }
        }

    @Cacheable(
        cacheNames = [PostQueryCacheNames.SEARCH],
        key =
            "'page=' + #page + ':size=' + #pageSize + ':sort=' + #sort.name()" +
                " + ':kw=' + T(com.back.boundedContexts.post.application.service.PostPublicReadQueryService).toCacheKeyToken(#kw)",
        condition =
            "#kw.trim().length() > 0 && !T(com.back.boundedContexts.post.application.service.PostPublicReadQueryService)" +
                ".shouldBypassSearchCache(#page, #kw)",
        sync = true,
    )
    override fun getPublicSearch(
        page: Int,
        pageSize: Int,
        kw: String,
        sort: PostSearchSortType1,
    ): PageDto<FeedPostDto> =
        executePublicSearch(
            page = page,
            pageSize = pageSize,
            kw = kw,
            tag = "",
            series = "",
            sort = sort,
        )

    @Cacheable(
        cacheNames = [PostQueryCacheNames.SEARCH],
        key =
            "T(com.back.boundedContexts.post.application.service.PostPublicReadQueryService)" +
                ".buildSearchCacheKeyStatic(#page, #pageSize, #sort, #kw, #tag, #series)",
        condition =
            "!T(com.back.boundedContexts.post.application.service.PostPublicReadQueryService)" +
                ".shouldBypassSearchCache(#page, #kw, #tag, #series)",
        sync = true,
    )
    override fun getPublicSearch(
        page: Int,
        pageSize: Int,
        kw: String,
        tag: String,
        series: String,
        sort: PostSearchSortType1,
    ): PageDto<FeedPostDto> =
        executePublicSearch(
            page = page,
            pageSize = pageSize,
            kw = kw,
            tag = tag,
            series = series,
            sort = sort,
        )

    override fun getPublicSearchFacets(
        kw: String,
        tag: String,
        series: String,
    ): PublicSearchFacetsResBody =
        runReadQuery(
            "search-facets",
            "kw=${kw.trim().take(40)} tag=${tag.trim().take(24)} series=${series.trim().take(24)}",
        ) {
            postReadBulkheadService.withSearchPermit {
                val bypass = shouldBypassSearchFacetsCache(kw = kw, tag = tag, series = series)
                val cacheKey = if (!bypass) buildSearchFacetsCacheKey(kw, tag, series) else null
                if (cacheKey != null) {
                    readCachedSearchFacets(cacheKey)?.let { cached ->
                        return@withSearchPermit cached
                    }
                }
                val loaded =
                    executeReadOnlyTransaction {
                        postUseCase.findPublicSearchFacets(kw, tag, series)
                    }
                if (cacheKey != null) {
                    cacheSearchFacets(cacheKey, loaded)
                }
                loaded
            }
        }

    private fun executePublicSearch(
        page: Int,
        pageSize: Int,
        kw: String,
        tag: String,
        series: String,
        sort: PostSearchSortType1,
    ): PageDto<FeedPostDto> {
        val normalizedTag = tag.trim()
        val normalizedSeries = series.trim()
        return runReadQuery(
            "search",
            "page=$page size=$pageSize sort=${sort.name} kw=${kw.trim().take(80)} " +
                "tag=${normalizedTag.take(40)} series=${normalizedSeries.take(40)}",
        ) {
            postReadBulkheadService.withSearchPermit {
                if (isSearchNegativeCached(page, pageSize, sort, kw, normalizedTag, normalizedSeries)) {
                    return@withSearchPermit PageDto(PagedResult(emptyList(), page, pageSize, 0))
                }
                val (postPage, pageDto) =
                    executeReadOnlyTransaction {
                        val loadedPage =
                            if (normalizedTag.isBlank() && normalizedSeries.isBlank()) {
                                postUseCase.findPagedByKw(kw, sort, page, pageSize)
                            } else {
                                postUseCase.findPagedByKw(kw, normalizedTag, normalizedSeries, sort, page, pageSize)
                            }
                        val snippetsByPostId =
                            if (kw.trim().isNotBlank() && loadedPage.content.isNotEmpty()) {
                                postUseCase.findSearchHighlightSnippets(kw, loadedPage.content.map { it.id }).orEmpty()
                            } else {
                                emptyMap()
                            }
                        loadedPage to toFeedPostDtoPage(loadedPage, snippetsByPostId)
                    }
                val negCacheKey = buildSearchCacheKey(page, pageSize, sort, kw, normalizedTag, normalizedSeries)
                if (shouldCacheSearchNegative(page, kw, normalizedTag, normalizedSeries) && postPage.content.isEmpty()) {
                    val written =
                        recordCacheWriteFailureSafe(PostQueryCacheNames.SEARCH_NEGATIVE, "put") {
                            cacheManager
                                .getCache(PostQueryCacheNames.SEARCH_NEGATIVE)
                                ?.put(negCacheKey, true)
                        }
                    if (written) recordCacheResult(PostQueryCacheNames.SEARCH_NEGATIVE, "put")
                } else if (pageDto.content.isNotEmpty()) {
                    recordCacheWriteFailureSafe(PostQueryCacheNames.SEARCH_NEGATIVE, "evict") {
                        cacheManager
                            .getCache(PostQueryCacheNames.SEARCH_NEGATIVE)
                            ?.evict(negCacheKey)
                    }
                }
                pageDto
            }
        }
    }

    @Cacheable(
        cacheNames = [PostQueryCacheNames.ITEMS],
        key =
            "'page=' + #page + ':size=' + #pageSize + ':sort=' + #sort.name()" +
                " + ':kw=' + T(com.back.boundedContexts.post.application.service.PostPublicReadQueryService).toCacheKeyToken(#kw)",
        condition =
            "!T(com.back.boundedContexts.post.application.service.PostPublicReadQueryService)" +
                ".shouldBypassItemsCache(#page, #kw)",
        sync = true,
    )
    override fun getPublicItems(
        page: Int,
        pageSize: Int,
        kw: String,
        sort: PostSearchSortType1,
    ): PageDto<PostDto> =
        runReadQuery(
            "items",
            "page=$page size=$pageSize sort=${sort.name} kw=${kw.trim().take(80)}",
        ) {
            val executeQuery: (() -> PageDto<PostDto>) -> PageDto<PostDto> =
                if (kw.isBlank()) postReadBulkheadService::withFeedPermit else postReadBulkheadService::withSearchPermit
            executeQuery {
                executeReadOnlyTransaction {
                    val postPage = postUseCase.findPagedByKw(kw, sort, page, pageSize)
                    PageDto(postPage.map(::PostDto))
                }
            }
        }

    override fun getPublicPostDetail(id: Long): PostWithContentDto =
        runReadQuery("detail", "id=$id") {
            postReadBulkheadService.withDetailPermit {
                if (isDetailNegativeCached(id)) {
                    throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
                }
                readCachedPublicPostDetailSnapshot(id)?.let { cachedSnapshot ->
                    return@withDetailPermit cachedSnapshot.toPostWithContentDto()
                }
                val preloadedMeta = readCachedDetailMeta(id)
                val preloadedContent = if (preloadedMeta != null) readCachedDetailContent(id) else null
                if (preloadedMeta != null && preloadedContent != null) {
                    val merged = preloadedMeta.merge(preloadedContent)
                    val snapshotCache = cacheManager.getCache(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT)
                    cachePublicPostDetailSnapshot(snapshotCache, id, merged)
                    return@withDetailPermit merged
                }

                executeReadOnlyTransaction {
                    withDetailCacheLock(id) {
                        val snapshotCache = cacheManager.getCache(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT)
                        val doubleChecked = readCachedPublicPostDetailSnapshot(id)
                        if (doubleChecked != null) {
                            return@withDetailCacheLock doubleChecked.toPostWithContentDto()
                        }

                        val (meta, loadedPost) = getOrLoadPublicPostDetailMeta(id)
                        val content = getOrLoadPublicPostDetailContent(id, loadedPost)
                        val merged = meta.merge(content)
                        cachePublicPostDetailSnapshot(snapshotCache, id, merged)
                        merged
                    }
                }
            }
        }

    private fun cachePublicPostDetailSnapshot(
        snapshotCache: Cache?,
        id: Long,
        detail: PostWithContentDto,
    ) {
        if (!shouldCacheDetailSnapshot(detail)) {
            recordCacheResult(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, "skip_large")
            return
        }
        val written =
            recordCacheWriteFailureSafe(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, "put") {
                snapshotCache?.put(id, PublicPostDetailSnapshotCacheDto.from(detail))
            }
        if (!written) return
        recordCacheResult(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, "put")
        recordCachePayloadSize(
            PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT,
            estimateDetailSnapshotPayloadSize(detail),
        )
    }

    override fun getPublicRelatedByAuthor(
        authorId: Long,
        excludePostId: Long?,
        limit: Int,
    ): List<FeedPostDto> =
        runReadQuery(
            "related-author",
            "authorId=$authorId excludePostId=${excludePostId ?: "_"} limit=$limit",
        ) {
            postReadBulkheadService.withExplorePermit {
                executeReadOnlyTransaction {
                    postUseCase
                        .findPublicByAuthorExceptPost(
                            authorId = authorId,
                            excludePostId = excludePostId,
                            limit = limit.coerceIn(1, 12),
                        ).mapNotNull(::toFeedPostDto)
                }
            }
        }

    @Cacheable(cacheNames = [PostQueryCacheNames.TAGS], key = "'public'", sync = true)
    override fun getPublicTagCounts(): List<TagCountDto> =
        runReadQuery("tags", "public=true") {
            postReadBulkheadService.withTagsPermit {
                executeReadOnlyTransaction {
                    postUseCase.getPublicTagCounts()
                }
            }
        }

    private fun resolveCachedPublicTagCounts(): List<TagCountDto> {
        val cache =
            try {
                cacheManager.getCache(PostQueryCacheNames.TAGS)
            } catch (exception: RuntimeException) {
                logger.warn("tag_cache_lookup_failed cache={}", PostQueryCacheNames.TAGS, exception)
                null
            }
        if (cache != null) {
            try {
                val cachedRaw = cache.get("public")?.get()
                if (cachedRaw is List<*>) {
                    val typed = cachedRaw.filterIsInstance<TagCountDto>()
                    if (typed.size == cachedRaw.size) {
                        return typed
                    }
                    logger.warn(
                        "tag_cache_value_mismatch cache={} key=public valueType={} -> evict",
                        PostQueryCacheNames.TAGS,
                        cachedRaw::class.java.name,
                    )
                    runCatching { cache.evict("public") }
                    recordCacheResult(PostQueryCacheNames.TAGS, "evict_mismatch")
                } else if (cachedRaw != null) {
                    logger.warn(
                        "tag_cache_value_mismatch cache={} key=public valueType={} -> evict",
                        PostQueryCacheNames.TAGS,
                        cachedRaw::class.java.name,
                    )
                    runCatching { cache.evict("public") }
                    recordCacheResult(PostQueryCacheNames.TAGS, "evict_mismatch")
                }
            } catch (exception: RuntimeException) {
                logger.warn(
                    "tag_cache_read_failed cache={} key=public -> fallback query",
                    PostQueryCacheNames.TAGS,
                    exception,
                )
                runCatching { cache.evict("public") }
                recordCacheResult(PostQueryCacheNames.TAGS, "evict_error")
            }
        }
        val proxied = selfProvider?.ifAvailable
        if (proxied != null && proxied !== this) {
            return proxied.getPublicTagCounts()
        }
        val loaded = getPublicTagCounts()
        if (cache != null) {
            recordCacheWriteFailureSafe(PostQueryCacheNames.TAGS, "put") {
                cache.put("public", loaded)
            }
        }
        return loaded
    }

    @Cacheable(
        cacheNames = [PostQueryCacheNames.BOOTSTRAP],
        key =
            "T(com.back.boundedContexts.post.application.service.PostPublicReadQueryService)" +
                ".buildBootstrapCacheKey(#pageSize, #sort, #tag)",
        sync = true,
    )
    override fun getPublicBootstrap(
        tag: String,
        pageSize: Int,
        sort: PostSearchSortType1,
    ): PublicPostsBootstrapDto =
        runReadQuery(
            "bootstrap",
            "pageSize=$pageSize sort=${sort.name} tag=${tag.take(80)}",
        ) {
            val normalizedTag = tag.trim()
            val safeSort = cursorCodec.requireCursorSort(sort)
            val safePageSize = pageSize.coerceIn(1, MAX_CURSOR_PAGE_SIZE)
            val feed =
                postReadBulkheadService.withFeedPermit {
                    executeReadOnlyTransaction {
                        val rows =
                            if (normalizedTag.isBlank()) {
                                postUseCase.findPublicByCursor(
                                    cursorSortValue = null,
                                    cursorId = null,
                                    limit = safePageSize + 2,
                                    sort = safeSort,
                                )
                            } else {
                                postUseCase.findPublicByTagCursor(
                                    tag = normalizedTag,
                                    cursorSortValue = null,
                                    cursorId = null,
                                    limit = safePageSize + 2,
                                    sort = safeSort,
                                )
                            }
                        toCursorFeedPageDto(rows, safePageSize, safeSort)
                    }
                }
            val tags =
                postReadBulkheadService.withTagsPermit {
                    executeReadOnlyTransaction {
                        postUseCase.getPublicTagCounts()
                    }
                }
            PublicPostsBootstrapDto(feed = feed, tags = tags)
        }

    @Cacheable(
        cacheNames = [PostQueryCacheNames.SITEMAP],
        key = "#limit",
        sync = true,
    )
    override fun getPublicSitemap(limit: Int): PublicSitemapPostsResBody = executePublicSitemap(limit = limit, cursorAfterId = null)

    override fun getPublicSitemap(
        limit: Int,
        cursor: String?,
    ): PublicSitemapPostsResBody {
        val validLimit = limit.coerceIn(1, MAX_SITEMAP_LIMIT)
        val afterId = cursorCodec.parseSitemapCursor(cursor)
        val cacheKey: Any = if (afterId == null) validLimit else "cursor:$validLimit:$afterId"
        readCachedSitemap(cacheKey)?.let { cached ->
            return cached
        }
        val body = executePublicSitemap(limit = validLimit, cursorAfterId = afterId)
        cacheSitemap(cacheKey, body)
        return body
    }

    private fun executePublicSitemap(
        limit: Int,
        cursorAfterId: Long?,
    ): PublicSitemapPostsResBody {
        val validLimit = limit.coerceIn(1, MAX_SITEMAP_LIMIT)
        return runReadQuery("sitemap", "limit=$validLimit afterId=${cursorAfterId ?: 0}") {
            postReadBulkheadService.withFeedPermit {
                executeReadOnlyTransaction {
                    val rows = postUseCase.getPublicSitemapItemsAfter(validLimit + 1, cursorAfterId)
                    val hasNext = rows.size > validLimit
                    val items = if (hasNext) rows.take(validLimit) else rows
                    val nextCursor =
                        if (hasNext && items.isNotEmpty()) {
                            cursorCodec.encodeSitemapCursor(items.last().id)
                        } else {
                            null
                        }
                    PublicSitemapPostsResBody(
                        items = items,
                        hasNext = hasNext && nextCursor != null,
                        nextCursor = nextCursor,
                    )
                }
            }
        }
    }

    @Cacheable(
        cacheNames = [PostQueryCacheNames.WIKILINK_CATALOG],
        key = "'public'",
        sync = true,
    )
    override fun getPublicWikilinkCatalog(): PublicWikilinkCatalogResBody =
        runReadQuery("wikilink-catalog", "public=true") {
            postReadBulkheadService.withFeedPermit {
                executeReadOnlyTransaction {
                    PublicWikilinkCatalogResBody(
                        items = postUseCase.getPublicWikilinkCatalogItems(WIKILINK_CATALOG_LIMIT),
                    )
                }
            }
        }

    override fun getPublicBacklinks(id: Long): PublicPostBacklinksResBody =
        runReadQuery("backlinks", "id=$id") {
            if (isDetailNegativeCached(id)) {
                throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
            }
            readCachedBacklinks(id)?.let { cached ->
                return@runReadQuery cached
            }
            executeReadOnlyTransaction {
                if (!postUseCase.isPublicDetailReadable(id)) {
                    markDetailNegativeCache(id)
                    throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
                }
                readCachedBacklinks(id)?.let { cached ->
                    return@executeReadOnlyTransaction cached
                }
                val (meta, _) = getOrLoadPublicPostDetailMeta(id)
                val normalizedTargetTitle = PostWikilinkScanner.normalizeTargetKey(meta.title)
                val batch0 =
                    postReadBulkheadService.withExplorePermit {
                        postUseCase.findPublicBacklinkCandidates(id, BACKLINK_CANDIDATES_LIMIT)
                    }
                val matchedById = LinkedHashMap<Long, PublicPostBacklinkItemDto>()
                var scannedCharsTotal = 0
                var sawTruncatedCandidate = false

                fun scanCandidates(candidates: List<PublicBacklinkCandidateProjection>) {
                    for (candidate in candidates) {
                        if (matchedById.size >= MAX_BACKLINKS_RESULT) break
                        if (scannedCharsTotal >= BACKLINK_TOTAL_SCAN_BUDGET_CHARS) break
                        if (matchedById.containsKey(candidate.id)) continue
                        if (candidate.content.length >= LEGACY_BACKLINK_SCAN_CHARS) {
                            sawTruncatedCandidate = true
                        }
                        scannedCharsTotal += minOf(candidate.content.length, BACKLINK_MAX_POST_SCAN_CHARS)
                        if (
                            PostWikilinkScanner.referencesTargetPost(
                                markdown = candidate.content,
                                targetPostId = id,
                                normalizedTargetTitle = normalizedTargetTitle,
                                maxScanChars = BACKLINK_MAX_POST_SCAN_CHARS,
                            )
                        ) {
                            val resolvedSummary =
                                candidate.summaryText?.trim()?.takeIf { it.isNotBlank() }
                                    ?: PostSummaryResolver.resolveAutomatic(candidate.title, candidate.content).text
                            matchedById[candidate.id] =
                                PublicPostBacklinkItemDto(
                                    id = candidate.id,
                                    title = candidate.title,
                                    summary = resolvedSummary,
                                    createdAt = candidate.createdAt,
                                    modifiedAt = candidate.modifiedAt,
                                )
                        }
                    }
                }

                scanCandidates(batch0)

                val needsDeepNarrowedScan =
                    matchedById.size < MAX_BACKLINKS_RESULT &&
                        scannedCharsTotal < BACKLINK_TOTAL_SCAN_BUDGET_CHARS &&
                        (batch0.size >= BACKLINK_CANDIDATES_LIMIT || sawTruncatedCandidate)
                var addedFromNarrowed = false
                if (needsDeepNarrowedScan) {
                    var cursorCreatedAt: Instant? = null
                    var cursorId: Long? = null
                    var batchIndex = 0
                    while (
                        batchIndex < MAX_BACKLINK_CANDIDATE_BATCHES &&
                        matchedById.size < MAX_BACKLINKS_RESULT &&
                        scannedCharsTotal < BACKLINK_TOTAL_SCAN_BUDGET_CHARS
                    ) {
                        val narrowedBatch =
                            postReadBulkheadService.withExplorePermit {
                                postUseCase.findPublicBacklinkCandidatesPage(
                                    targetPostId = id,
                                    targetTitle = meta.title,
                                    cursorCreatedAt = cursorCreatedAt,
                                    cursorId = cursorId,
                                    limit = BACKLINK_CANDIDATES_LIMIT,
                                    maxScanChars = BACKLINK_MAX_POST_SCAN_CHARS,
                                )
                            }
                        if (narrowedBatch.isEmpty()) break
                        val beforeSize = matchedById.size
                        scanCandidates(narrowedBatch)
                        if (matchedById.size > beforeSize) {
                            addedFromNarrowed = true
                        }
                        if (narrowedBatch.size < BACKLINK_CANDIDATES_LIMIT) break
                        val tail = narrowedBatch.last()
                        cursorCreatedAt = tail.createdAt
                        cursorId = tail.id
                        batchIndex++
                    }
                }

                val backlinks =
                    if (addedFromNarrowed) {
                        matchedById.values.sortedWith(
                            compareByDescending<PublicPostBacklinkItemDto> { it.createdAt }.thenByDescending { it.id },
                        )
                    } else {
                        matchedById.values.toList()
                    }
                val body = PublicPostBacklinksResBody(items = backlinks)
                cacheBacklinks(id, body)
                body
            }
        }

    override fun getPostSeries(id: Long): PublicPostSeriesResBody =
        runReadQuery("series", "id=$id") {
            postReadBulkheadService.withExplorePermit {
                if (isDetailNegativeCached(id)) {
                    throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
                }
                val preloadedMeta = readCachedDetailMeta(id)
                if (preloadedMeta != null) {
                    val cachedSeriesName = preloadedMeta.seriesName?.trim()?.takeIf { it.isNotEmpty() }
                    if (!preloadedMeta.listed || cachedSeriesName == null) {
                        return@withExplorePermit PublicPostSeriesResBody(seriesName = null, items = emptyList())
                    }
                    readCachedSeriesPosts(cachedSeriesName)?.let { cachedSeries ->
                        return@withExplorePermit PublicPostSeriesResBody(
                            seriesName = cachedSeriesName,
                            items = cachedSeries.items,
                        )
                    }
                }
                executeReadOnlyTransaction {
                    val meta = preloadedMeta ?: getOrLoadPublicPostDetailMeta(id).first
                    val seriesName = meta.seriesName?.trim()?.takeIf { it.isNotEmpty() }
                    if (!meta.listed || seriesName == null) {
                        return@executeReadOnlyTransaction PublicPostSeriesResBody(seriesName = null, items = emptyList())
                    }
                    readCachedSeriesPosts(seriesName)?.let { cachedSeries ->
                        return@executeReadOnlyTransaction PublicPostSeriesResBody(
                            seriesName = seriesName,
                            items = cachedSeries.items,
                        )
                    }
                    val items = postUseCase.findPublishedSeriesPosts(seriesName)
                    cacheSeriesPosts(seriesName, CachedPublicPostSeries(items))
                    PublicPostSeriesResBody(seriesName = seriesName, items = items)
                }
            }
        }

    override fun getPublicSeriesArchive(): PublicSeriesArchiveListResBody =
        runReadQuery("series-archive", "public=true") {
            postReadBulkheadService.withFeedPermit {
                readCachedSeriesArchive()?.let { cached ->
                    return@withFeedPermit cached
                }
                executeReadOnlyTransaction {
                    readCachedSeriesArchive()?.let { cached ->
                        return@executeReadOnlyTransaction cached
                    }
                    val rows = postUseCase.findPublicSeriesArchiveRows()
                    if (rows.isEmpty()) {
                        val empty = PublicSeriesArchiveListResBody()
                        cacheSeriesArchive(empty)
                        return@executeReadOnlyTransaction empty
                    }
                    val tagsByPostId = postUseCase.findPublicSeriesPostTags()
                    val groupedRows = LinkedHashMap<String, MutableList<PublicSeriesArchiveRowProjection>>()
                    for (row in rows) {
                        val normalizedName = row.seriesName.trim()
                        if (normalizedName.isEmpty()) continue
                        groupedRows.getOrPut(normalizedName) { ArrayList() }.add(row)
                    }

                    val groups =
                        groupedRows.entries
                            .map { (seriesName, seriesRows) ->
                                buildSeriesArchiveGroup(seriesName, seriesRows, tagsByPostId)
                            }.sortedWith(
                                compareByDescending<PublicSeriesArchiveGroupDto> { it.latestUpdatedAt }
                                    .thenByDescending { it.postCount }
                                    .thenBy { it.seriesName.lowercase() }
                                    .thenBy { it.seriesName },
                            )
                    val body =
                        PublicSeriesArchiveListResBody(
                            series = groups,
                            totalSeriesCount = groups.size,
                            totalPostCount = rows.size,
                        )
                    cacheSeriesArchive(body)
                    body
                }
            }
        }

    private fun buildSeriesArchiveGroup(
        seriesName: String,
        seriesRows: List<PublicSeriesArchiveRowProjection>,
        tagsByPostId: Map<Long, List<String>>,
    ): PublicSeriesArchiveGroupDto {
        val sortedRows =
            seriesRows.sortedWith(
                compareBy<PublicSeriesArchiveRowProjection, Int?>(nullsLast()) { it.seriesOrder }
                    .thenBy { it.createdAt }
                    .thenBy { it.id },
            )
        var latestUpdatedAt = sortedRows.first().modifiedAt
        val tagFrequency = HashMap<String, Pair<String, Int>>()
        val items =
            sortedRows.map { row ->
                val rowLatest = maxOf(row.modifiedAt, row.publishedAt ?: row.createdAt)
                if (rowLatest.isAfter(latestUpdatedAt)) {
                    latestUpdatedAt = rowLatest
                }
                val postTags = tagsByPostId[row.id].orEmpty()
                val seenPerPost = HashSet<String>()
                for (rawTag in postTags) {
                    val trimmed = rawTag.trim()
                    if (trimmed.isEmpty()) continue
                    val lower = trimmed.lowercase()
                    if (lower == PINNED_TAG_KEY || !seenPerPost.add(lower)) continue
                    val existing = tagFrequency[lower]
                    if (existing == null) {
                        tagFrequency[lower] = trimmed to 1
                    } else {
                        val bestDisplay = if (trimmed < existing.first) trimmed else existing.first
                        tagFrequency[lower] = bestDisplay to (existing.second + 1)
                    }
                }
                PublicSeriesArchiveItemDto(
                    id = row.id,
                    title = row.title,
                    summary = row.summary,
                    seriesOrder = row.seriesOrder,
                    createdAt = row.createdAt,
                    modifiedAt = row.modifiedAt,
                    publishedAt = row.publishedAt,
                )
            }
        val topTags =
            tagFrequency.values
                .sortedWith(
                    compareByDescending<Pair<String, Int>> { it.second }
                        .thenBy { it.first.lowercase() }
                        .thenBy { it.first },
                ).take(MAX_SERIES_ARCHIVE_TAGS)
                .map { it.first }
        return PublicSeriesArchiveGroupDto(
            seriesName = seriesName,
            postCount = items.size,
            latestUpdatedAt = latestUpdatedAt,
            tags = topTags,
            items = items,
        )
    }

    override fun getAdjacentPosts(id: Long): AdjacentPostsDto =
        runReadQuery("adjacent", "id=$id") {
            postReadBulkheadService.withExplorePermit {
                if (isDetailNegativeCached(id)) {
                    throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
                }
                readCachedAdjacentPosts(id)?.let { cached ->
                    return@withExplorePermit cached
                }
                executeReadOnlyTransaction {
                    if (!postUseCase.isPublicDetailReadable(id)) {
                        markDetailNegativeCache(id)
                        throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
                    }
                    readCachedAdjacentPosts(id)?.let { cached ->
                        return@executeReadOnlyTransaction cached
                    }

                    val (meta, _) = getOrLoadPublicPostDetailMeta(id)
                    if (!meta.listed) {
                        val empty = AdjacentPostsDto(null, null)
                        cacheAdjacentPosts(id, empty)
                        return@executeReadOnlyTransaction empty
                    }

                    val (prevPost, nextPost) = postUseCase.findAdjacentPublicPosts(meta.createdAt, meta.id)
                    val result =
                        AdjacentPostsDto(
                            previousPost = prevPost?.let(::toFeedPostDto),
                            nextPost = nextPost?.let(::toFeedPostDto),
                        )
                    cacheAdjacentPosts(id, result)
                    result
                }
            }
        }

    private fun readCachedAdjacentPosts(id: Long): AdjacentPostsDto? {
        val cache = cacheManager.getCache(PostQueryCacheNames.ADJACENT_POSTS) ?: return null
        val cached = cache.get(id, AdjacentPostsDto::class.java)
        if (cached != null) {
            recordCacheResult(PostQueryCacheNames.ADJACENT_POSTS, "hit")
            return cached
        }
        recordCacheResult(PostQueryCacheNames.ADJACENT_POSTS, "miss")
        return null
    }

    private fun cacheAdjacentPosts(
        id: Long,
        dto: AdjacentPostsDto,
    ) {
        val cache = cacheManager.getCache(PostQueryCacheNames.ADJACENT_POSTS) ?: return
        val written =
            recordCacheWriteFailureSafe(PostQueryCacheNames.ADJACENT_POSTS, "put") {
                cache.put(id, dto)
            }
        if (!written) return
        recordCacheResult(PostQueryCacheNames.ADJACENT_POSTS, "put")
        recordCachePayloadSize(PostQueryCacheNames.ADJACENT_POSTS, estimateAdjacentPayloadSize(dto))
    }

    private fun estimateAdjacentPayloadSize(dto: AdjacentPostsDto): Int {
        var size = 64
        dto.previousPost?.let { size += it.title.length + it.summary.length + 128 }
        dto.nextPost?.let { size += it.title.length + it.summary.length + 128 }
        return size
    }

    private fun <T> runReadQuery(
        endpoint: String,
        detail: String,
        block: () -> T,
    ): T {
        val startedAt = System.nanoTime()
        val metricEndpoint = endpoint.trim().ifBlank { "unknown" }.take(40)
        try {
            val result = block()
            meterRegistry
                ?.timer("post.read.endpoint.duration", "endpoint", metricEndpoint, "status", "success")
                ?.record(System.nanoTime() - startedAt, TimeUnit.NANOSECONDS)
            return result
        } catch (exception: Exception) {
            val safeEndpoint =
                endpoint
                    .replace('\r', ' ')
                    .replace('\n', ' ')
                    .replace('\t', ' ')
                    .trim()
                    .take(MAX_LOG_FIELD_LENGTH)
            val safeDetail =
                detail
                    .replace('\r', ' ')
                    .replace('\n', ' ')
                    .replace('\t', ' ')
                    .trim()
                    .take(MAX_LOG_FIELD_LENGTH)
            logger.error(
                "post_public_read_failed endpoint={} detail={} exception={}",
                safeEndpoint,
                safeDetail,
                exception::class.java.simpleName,
                exception,
            )
            meterRegistry
                ?.timer("post.read.endpoint.duration", "endpoint", metricEndpoint, "status", "failed")
                ?.record(System.nanoTime() - startedAt, TimeUnit.NANOSECONDS)
            throw exception
        }
    }

    private fun isSearchNegativeCached(
        page: Int,
        pageSize: Int,
        sort: PostSearchSortType1,
        kw: String,
        tag: String = "",
        series: String = "",
    ): Boolean {
        if (!shouldCacheSearchNegative(page, kw, tag, series)) return false
        val cacheKey = buildSearchCacheKey(page, pageSize, sort, kw, tag, series)
        val cached =
            readNegativeCacheFlag(
                cacheName = PostQueryCacheNames.SEARCH_NEGATIVE,
                cacheKey = cacheKey,
            )
        recordCacheResult(PostQueryCacheNames.SEARCH_NEGATIVE, if (cached) "hit" else "miss")
        return cached
    }

    private fun shouldCacheSearchNegative(
        page: Int,
        kw: String,
        tag: String = "",
        series: String = "",
    ): Boolean = page == 1 && !shouldBypassSearchCache(page, kw, tag, series)

    private fun buildSearchCacheKey(
        page: Int,
        pageSize: Int,
        sort: PostSearchSortType1,
        kw: String,
        tag: String = "",
        series: String = "",
    ): String = buildSearchCacheKeyStatic(page, pageSize, sort, kw, tag, series)

    private fun buildSearchFacetsCacheKey(
        kw: String,
        tag: String,
        series: String,
    ): String = "facets:kw=${toCacheKeyToken(kw)}:tag=${toCacheKeyToken(tag)}:series=${toCacheKeyToken(series)}"

    private fun readCachedSearchFacets(key: String): PublicSearchFacetsResBody? {
        val cache = cacheManager.getCache(PostQueryCacheNames.SEARCH_FACETS) ?: return null
        return try {
            val cached = cache.get(key, PublicSearchFacetsResBody::class.java)
            recordCacheResult(PostQueryCacheNames.SEARCH_FACETS, if (cached != null) "hit" else "miss")
            cached
        } catch (exception: RuntimeException) {
            logger.warn("search_facets_cache_read_failed cache={} key={} -> evict", PostQueryCacheNames.SEARCH_FACETS, key, exception)
            runCatching { cache.evict(key) }
            null
        }
    }

    private fun cacheSearchFacets(
        key: String,
        body: PublicSearchFacetsResBody,
    ) {
        val cache = cacheManager.getCache(PostQueryCacheNames.SEARCH_FACETS) ?: return
        val written =
            recordCacheWriteFailureSafe(PostQueryCacheNames.SEARCH_FACETS, "put") {
                cache.put(key, body)
            }
        if (written) recordCacheResult(PostQueryCacheNames.SEARCH_FACETS, "put")
    }

    private fun readCachedSitemap(key: Any): PublicSitemapPostsResBody? {
        val cache = cacheManager.getCache(PostQueryCacheNames.SITEMAP) ?: return null
        return try {
            val cached = cache.get(key, PublicSitemapPostsResBody::class.java)
            recordCacheResult(PostQueryCacheNames.SITEMAP, if (cached != null) "hit" else "miss")
            cached
        } catch (exception: RuntimeException) {
            logger.warn("sitemap_cache_read_failed cache={} key={} -> evict", PostQueryCacheNames.SITEMAP, key, exception)
            runCatching { cache.evict(key) }
            null
        }
    }

    private fun cacheSitemap(
        key: Any,
        body: PublicSitemapPostsResBody,
    ) {
        val cache = cacheManager.getCache(PostQueryCacheNames.SITEMAP) ?: return
        val written =
            recordCacheWriteFailureSafe(PostQueryCacheNames.SITEMAP, "put") {
                cache.put(key, body)
            }
        if (written) recordCacheResult(PostQueryCacheNames.SITEMAP, "put")
    }

    private fun readCachedSeriesArchive(): PublicSeriesArchiveListResBody? {
        val cache = cacheManager.getCache(PostQueryCacheNames.SERIES_LIST) ?: return null
        return try {
            val cached = cache.get(PUBLIC_SERIES_ARCHIVE_CACHE_KEY, PublicSeriesArchiveListResBody::class.java)
            recordCacheResult(PostQueryCacheNames.SERIES_LIST, if (cached != null) "hit" else "miss")
            cached
        } catch (exception: RuntimeException) {
            logger.warn(
                "series_archive_cache_read_failed cache={} key={} -> evict",
                PostQueryCacheNames.SERIES_LIST,
                PUBLIC_SERIES_ARCHIVE_CACHE_KEY,
                exception,
            )
            runCatching { cache.evict(PUBLIC_SERIES_ARCHIVE_CACHE_KEY) }
            null
        }
    }

    private fun cacheSeriesArchive(body: PublicSeriesArchiveListResBody) {
        val cache = cacheManager.getCache(PostQueryCacheNames.SERIES_LIST) ?: return
        val written =
            recordCacheWriteFailureSafe(PostQueryCacheNames.SERIES_LIST, "put") {
                cache.put(PUBLIC_SERIES_ARCHIVE_CACHE_KEY, body)
            }
        if (written) {
            recordCacheResult(PostQueryCacheNames.SERIES_LIST, "put")
        }
    }

    private fun isDetailNegativeCached(id: Long): Boolean {
        val cached =
            readNegativeCacheFlag(
                cacheName = PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE,
                cacheKey = id,
            )
        recordCacheResult(PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE, if (cached) "hit" else "miss")
        return cached
    }

    private fun markDetailNegativeCache(id: Long) {
        val written =
            recordCacheWriteFailureSafe(PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE, "put") {
                cacheManager
                    .getCache(PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE)
                    ?.put(id, true)
            }
        if (written) {
            recordCacheResult(PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE, "put")
        }
    }

    private fun recordCacheWriteFailureSafe(
        cacheName: String,
        operation: String,
        write: () -> Unit,
    ): Boolean {
        try {
            write()
            return true
        } catch (exception: RuntimeException) {
            meterRegistry
                ?.counter("post.read.cache.write.failure", "cache", cacheName, "operation", operation)
                ?.increment()
            logger.warn("Cache write failed (cache={}, operation={})", cacheName, operation, exception)
            return false
        }
    }

    /**
     * 음수 캐시는 "true" 센티널만 유효값으로 인정한다.
     * 배포/직렬화 정책 전환으로 타입이 달라도 500으로 전파하지 않고 miss+evict로 복구한다.
     */
    private fun readNegativeCacheFlag(
        cacheName: String,
        cacheKey: Any,
    ): Boolean {
        val cache = cacheManager.getCache(cacheName) ?: return false
        return try {
            val rawValue = cache.get(cacheKey)?.get() ?: return false
            if (rawValue.toBooleanSentinel() == true) {
                true
            } else {
                logger.warn(
                    "negative_cache_value_mismatch cache={} key={} valueType={} value={} -> evict",
                    cacheName,
                    sanitizeLogField(cacheKey.toString(), MAX_CACHE_KEY_LOG_LENGTH),
                    rawValue::class.java.name,
                    sanitizeLogField(rawValue.toString(), MAX_CACHE_VALUE_LOG_LENGTH),
                )
                cache.evict(cacheKey)
                recordCacheResult(cacheName, "evict_mismatch")
                false
            }
        } catch (exception: RuntimeException) {
            logger.warn(
                "negative_cache_read_failed cache={} key={} -> fallback miss",
                cacheName,
                sanitizeLogField(cacheKey.toString(), MAX_CACHE_KEY_LOG_LENGTH),
                exception,
            )
            runCatching { cache.evict(cacheKey) }
            recordCacheResult(cacheName, "evict_error")
            false
        }
    }

    private fun Any.toBooleanSentinel(): Boolean? =
        when (this) {
            is Boolean -> this
            is String ->
                when (this.trim().lowercase()) {
                    "true",
                    "1",
                    "yes",
                    "y",
                    "on",
                    -> true
                    "false",
                    "0",
                    "no",
                    "n",
                    "off",
                    -> false
                    else -> null
                }
            is Number -> this.toInt() != 0
            else -> null
        }

    private fun sanitizeLogField(
        value: String,
        maxLength: Int,
    ): String =
        value
            .replace('\r', ' ')
            .replace('\n', ' ')
            .replace('\t', ' ')
            .trim()
            .take(maxLength)

    private fun getOrLoadPublicPostDetailContent(
        id: Long,
        loadedPost: Post?,
    ): PublicPostDetailContentCacheDto {
        val contentCache = cacheManager.getCache(PostQueryCacheNames.DETAIL_PUBLIC_CONTENT)
        val cached = contentCache?.get(id, PublicPostDetailContentCacheDto::class.java)
        if (cached != null) {
            recordCacheResult(PostQueryCacheNames.DETAIL_PUBLIC_CONTENT, "hit")
            return cached
        }
        recordCacheResult(PostQueryCacheNames.DETAIL_PUBLIC_CONTENT, "miss")

        val loaded =
            if (loadedPost != null) {
                PublicPostDetailContentCacheDto.from(loadedPost)
            } else {
                postUseCase.findPublicDetailContentById(id)
                    ?: run {
                        runCatching {
                            cacheManager.getCache(PostQueryCacheNames.DETAIL_PUBLIC_META)?.evict(id)
                        }
                        markDetailNegativeCache(id)
                        throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
                    }
            }

        if (shouldCacheDetailContent(loaded)) {
            val written =
                recordCacheWriteFailureSafe(PostQueryCacheNames.DETAIL_PUBLIC_CONTENT, "put") {
                    contentCache?.put(id, loaded)
                }
            if (written) {
                recordCacheResult(PostQueryCacheNames.DETAIL_PUBLIC_CONTENT, "put")
                recordCachePayloadSize(
                    PostQueryCacheNames.DETAIL_PUBLIC_CONTENT,
                    loaded.content.length + (loaded.contentHtml?.length ?: 0),
                )
            }
        } else {
            recordCacheResult(PostQueryCacheNames.DETAIL_PUBLIC_CONTENT, "skip_large")
        }
        return loaded
    }

    private fun shouldCacheDetailContent(content: PublicPostDetailContentCacheDto): Boolean {
        val plainLength = content.content.length
        val htmlLength = content.contentHtml?.length ?: 0
        val totalLength = plainLength + htmlLength
        return totalLength <= detailContentCacheLimit
    }

    private fun readCachedDetailMeta(id: Long): PublicPostDetailMetaCacheDto? {
        val metaCache = cacheManager.getCache(PostQueryCacheNames.DETAIL_PUBLIC_META) ?: return null
        val cached =
            try {
                metaCache.get(id, PublicPostDetailMetaCacheDto::class.java)
            } catch (exception: RuntimeException) {
                logger.warn(
                    "detail_meta_cache_read_failed cache={} key={} -> evict",
                    PostQueryCacheNames.DETAIL_PUBLIC_META,
                    id,
                    exception,
                )
                runCatching { metaCache.evict(id) }
                null
            }
        if (cached != null) {
            recordCacheResult(PostQueryCacheNames.DETAIL_PUBLIC_META, "hit")
        }
        return cached
    }

    private fun readCachedDetailContent(id: Long): PublicPostDetailContentCacheDto? {
        val contentCache = cacheManager.getCache(PostQueryCacheNames.DETAIL_PUBLIC_CONTENT) ?: return null
        val cached =
            try {
                contentCache.get(id, PublicPostDetailContentCacheDto::class.java)
            } catch (exception: RuntimeException) {
                logger.warn(
                    "detail_content_cache_read_failed cache={} key={} -> evict",
                    PostQueryCacheNames.DETAIL_PUBLIC_CONTENT,
                    id,
                    exception,
                )
                runCatching { contentCache.evict(id) }
                null
            }
        if (cached != null) {
            recordCacheResult(PostQueryCacheNames.DETAIL_PUBLIC_CONTENT, "hit")
        }
        return cached
    }

    private fun readCachedSeriesPosts(seriesName: String): CachedPublicPostSeries? {
        val cache = cacheManager.getCache(PostQueryCacheNames.SERIES) ?: return null
        val key = buildSeriesCacheKey(seriesName)
        return try {
            val cached = cache.get(key, CachedPublicPostSeries::class.java)
            recordCacheResult(PostQueryCacheNames.SERIES, if (cached != null) "hit" else "miss")
            cached
        } catch (exception: RuntimeException) {
            logger.warn(
                "series_cache_read_failed cache={} key={} -> evict",
                PostQueryCacheNames.SERIES,
                key,
                exception,
            )
            runCatching { cache.evict(key) }
            recordCacheResult(PostQueryCacheNames.SERIES, "evict_error")
            null
        }
    }

    private fun cacheSeriesPosts(
        seriesName: String,
        body: CachedPublicPostSeries,
    ) {
        val cache = cacheManager.getCache(PostQueryCacheNames.SERIES) ?: return
        val key = buildSeriesCacheKey(seriesName)
        val written =
            recordCacheWriteFailureSafe(PostQueryCacheNames.SERIES, "put") {
                cache.put(key, body)
            }
        if (!written) return
        recordCacheResult(PostQueryCacheNames.SERIES, "put")
        recordCachePayloadSize(
            PostQueryCacheNames.SERIES,
            body.items.sumOf { item -> item.title.length + 48 } + 32,
        )
    }

    private fun <T> executeReadOnlyTransaction(action: () -> T): T {
        val manager = transactionManager ?: return action()
        val template =
            TransactionTemplate(manager).apply {
                propagationBehavior = TransactionDefinition.PROPAGATION_REQUIRED
                isReadOnly = true
            }
        var result: Any? = null
        template.executeWithoutResult {
            result = action()
        }
        @Suppress("UNCHECKED_CAST")
        return result as T
    }

    private fun readCachedPublicPostDetailSnapshot(id: Long): PublicPostDetailSnapshotCacheDto? {
        val cached =
            cacheManager
                .getCache(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT)
                ?.get(id, PublicPostDetailSnapshotCacheDto::class.java)
        if (cached != null) {
            recordCacheResult(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, "hit")
            return cached
        }
        recordCacheResult(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, "miss")
        return null
    }

    private fun readCachedBacklinks(id: Long): PublicPostBacklinksResBody? {
        val cache = cacheManager.getCache(PostQueryCacheNames.BACKLINKS) ?: return null
        return try {
            val cached = cache.get(id, PublicPostBacklinksResBody::class.java)
            recordCacheResult(PostQueryCacheNames.BACKLINKS, if (cached != null) "hit" else "miss")
            cached
        } catch (exception: RuntimeException) {
            logger.warn(
                "backlinks_cache_read_failed cache={} key={} -> evict",
                PostQueryCacheNames.BACKLINKS,
                id,
                exception,
            )
            runCatching { cache.evict(id) }
            recordCacheResult(PostQueryCacheNames.BACKLINKS, "evict_error")
            null
        }
    }

    private fun cacheBacklinks(
        id: Long,
        body: PublicPostBacklinksResBody,
    ) {
        val cache = cacheManager.getCache(PostQueryCacheNames.BACKLINKS) ?: return
        val written =
            recordCacheWriteFailureSafe(PostQueryCacheNames.BACKLINKS, "put") {
                cache.put(id, body)
            }
        if (!written) return
        recordCacheResult(PostQueryCacheNames.BACKLINKS, "put")
        recordCachePayloadSize(PostQueryCacheNames.BACKLINKS, estimateBacklinksPayloadSize(body))
    }

    private fun estimateBacklinksPayloadSize(body: PublicPostBacklinksResBody): Int =
        body.items.sumOf { item -> item.title.length + item.summary.length + 64 } + 64

    private fun getOrLoadPublicPostDetailMeta(id: Long): Pair<PublicPostDetailMetaCacheDto, Post?> {
        val metaCache = cacheManager.getCache(PostQueryCacheNames.DETAIL_PUBLIC_META)
        val cached = metaCache?.get(id, PublicPostDetailMetaCacheDto::class.java)
        if (cached != null) {
            recordCacheResult(PostQueryCacheNames.DETAIL_PUBLIC_META, "hit")
            return cached to null
        }
        recordCacheResult(PostQueryCacheNames.DETAIL_PUBLIC_META, "miss")

        val post =
            postUseCase.findPublicDetailById(id)
                ?: run {
                    markDetailNegativeCache(id)
                    throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
                }
        post.checkActorCanRead(null)
        val loaded = PublicPostDetailMetaCacheDto.from(post)
        val written =
            recordCacheWriteFailureSafe(PostQueryCacheNames.DETAIL_PUBLIC_META, "put") {
                metaCache?.put(id, loaded)
            }
        if (written) {
            recordCacheResult(PostQueryCacheNames.DETAIL_PUBLIC_META, "put")
            recordCachePayloadSize(PostQueryCacheNames.DETAIL_PUBLIC_META, estimateDetailMetaPayloadSize(loaded))
        }
        return loaded to post
    }

    private class DetailCacheLock {
        @JvmField
        var waiters: Int = 0
    }

    private fun <T> withDetailCacheLock(
        id: Long,
        supplier: () -> T,
    ): T {
        val lock =
            detailCacheLockRegistry.compute(id) { _, existing ->
                (existing ?: DetailCacheLock()).also { it.waiters += 1 }
            }!!
        return try {
            synchronized(lock) {
                supplier()
            }
        } finally {
            detailCacheLockRegistry.computeIfPresent(id) { _, current ->
                current.waiters -= 1
                if (current.waiters <= 0) null else current
            }
        }
    }

    private fun recordCacheResult(
        cacheName: String,
        result: String,
    ) {
        meterRegistry?.counter("post.read.cache.result", "cache", cacheName, "result", result)?.increment()
    }

    private fun recordCachePayloadSize(
        cacheName: String,
        bytes: Int,
    ) {
        val safeBytes = bytes.coerceAtLeast(0)
        meterRegistry?.summary("post.read.cache.payload.bytes", "cache", cacheName)?.record(safeBytes.toDouble())
        val maxRef =
            cachePayloadMaxBytes.computeIfAbsent(cacheName) {
                val ref = AtomicLong(0)
                val tags = listOf(Tag.of("cache", cacheName))
                meterRegistry?.gauge(
                    "post.read.cache.payload.max.bytes",
                    tags,
                    ref,
                )
                ref
            }
        maxRef.accumulateAndGet(safeBytes.toLong()) { prev, current -> max(prev, current) }
    }

    private fun estimateDetailMetaPayloadSize(meta: PublicPostDetailMetaCacheDto): Int =
        meta.title.length +
            meta.authorName.length +
            meta.authorUsername.length +
            meta.authorProfileImageUrl.length +
            meta.authorProfileImageDirectUrl.length +
            128

    private fun shouldCacheDetailSnapshot(detail: PostWithContentDto): Boolean =
        estimateDetailSnapshotPayloadSize(detail) <= detailSnapshotCacheLimit

    private fun estimateDetailSnapshotPayloadSize(detail: PostWithContentDto): Int =
        detail.title.length +
            detail.authorName.length +
            detail.authorUsername.length +
            detail.authorProfileImageUrl.length +
            detail.authorProfileImageDirectUrl.length +
            detail.content.length +
            (detail.contentHtml?.length ?: 0) +
            256

    private fun toFeedPostDtoPage(
        postPage: PagedResult<Post>,
        snippetsByPostId: Map<Long, String> = emptyMap(),
    ): PageDto<FeedPostDto> =
        PageDto(
            PagedResult(
                content =
                    postPage.content.mapNotNull { post ->
                        toFeedPostDto(post, snippetsByPostId[post.id])
                    },
                page = postPage.page,
                pageSize = postPage.pageSize,
                totalElements = postPage.totalElements,
            ),
        )

    private fun toCursorFeedPageDto(
        rows: List<Post>,
        pageSize: Int,
        sort: PostSearchSortType1,
    ): CursorFeedPageDto {
        if (rows.isEmpty()) {
            return CursorFeedPageDto(
                content = emptyList(),
                pageSize = pageSize,
                hasNext = false,
                nextCursor = null,
            )
        }

        val cursorRows =
            rows.mapNotNull { post ->
                cursorCodec.toCursorPostRow(post, sort) { postId, exception ->
                    recordFeedPostDtoMappingFailure(postId, FeedPostDtoMappingFailureType.CORE, exception)
                }
            }
        if (cursorRows.isEmpty()) {
            return CursorFeedPageDto(
                content = emptyList(),
                pageSize = pageSize,
                hasNext = false,
                nextCursor = null,
            )
        }

        val hasNext = cursorRows.size > pageSize
        val currentRows = cursorRows.take(pageSize)
        val content = currentRows.mapNotNull { row -> toFeedPostDto(row.post) }
        val nextCursor =
            if (hasNext) {
                currentRows.lastOrNull()?.let { cursorCodec.encodeCursor(it.sortValue, it.post.id, sort) }
            } else {
                null
            }

        return CursorFeedPageDto(
            content = content,
            pageSize = pageSize,
            hasNext = hasNext && nextCursor != null,
            nextCursor = nextCursor,
        )
    }

    private fun toFeedPostDto(
        post: Post,
        highlightSnippet: String? = null,
    ): FeedPostDto? =
        runCatching {
            val base = FeedPostDto.from(post, ::recordFeedPostDtoMappingFailure)
            if (highlightSnippet.isNullOrEmpty()) base else base.copy(highlightSnippet = highlightSnippet)
        }.getOrElse { exception ->
            recordFeedPostDtoMappingFailure(post.id, FeedPostDtoMappingFailureType.CORE, exception)
            null
        }

    private fun recordFeedPostDtoMappingFailure(
        postId: Long,
        failureType: FeedPostDtoMappingFailureType,
        exception: Throwable,
    ) {
        logger.warn(
            "post_feed_dto_mapping_failed postId={} failureType={} exception={}",
            postId,
            failureType.metricTag,
            exception::class.java.simpleName,
            exception,
        )
        meterRegistry
            ?.counter("post.feed.dto.mapping.failure", "failureType", failureType.metricTag)
            ?.increment()
    }

    companion object {
        private val WHITESPACE_REGEX = Regex("\\s+")

        @JvmStatic
        fun normalizeCacheToken(raw: String): String =
            raw
                .trim()
                .replace(WHITESPACE_REGEX, " ")
                .lowercase()

        @JvmStatic
        fun toCacheKeyToken(raw: String): String {
            val normalized = normalizeCacheToken(raw)
            if (normalized.isBlank()) return "_"
            if (normalized.length <= CACHE_KEY_DIRECT_MAX_LENGTH) return normalized
            return "__h:${sha256Hex(normalized)}"
        }

        @JvmStatic
        fun shouldBypassExploreCache(
            page: Int,
            kw: String,
            tag: String,
        ): Boolean {
            val normalizedKw = normalizeCacheToken(kw)
            val normalizedTag = normalizeCacheToken(tag)
            return page > MAX_CACHEABLE_PAGE ||
                normalizedKw.length > MAX_CACHEABLE_KW_LENGTH ||
                normalizedTag.length > MAX_CACHEABLE_TAG_LENGTH ||
                normalizedKw.length + normalizedTag.length > MAX_CACHEABLE_TOTAL_LENGTH
        }

        @JvmStatic
        @JvmOverloads
        fun shouldBypassSearchCache(
            page: Int,
            kw: String,
            tag: String = "",
            series: String = "",
        ): Boolean {
            val normalizedKw = normalizeCacheToken(kw)
            val normalizedTag = normalizeCacheToken(tag)
            val normalizedSeries = normalizeCacheToken(series)
            if (normalizedKw.isBlank() && normalizedTag.isBlank() && normalizedSeries.isBlank()) return true
            return page > MAX_CACHEABLE_PAGE ||
                normalizedKw.length > MAX_CACHEABLE_KW_LENGTH ||
                normalizedTag.length > MAX_CACHEABLE_TAG_LENGTH ||
                normalizedSeries.length > MAX_CACHEABLE_TAG_LENGTH ||
                normalizedKw.length + normalizedTag.length + normalizedSeries.length > MAX_CACHEABLE_TOTAL_LENGTH
        }

        @JvmStatic
        @JvmOverloads
        fun shouldBypassSearchFacetsCache(
            kw: String,
            tag: String = "",
            series: String = "",
        ): Boolean {
            val normalizedKw = normalizeCacheToken(kw)
            val normalizedTag = normalizeCacheToken(tag)
            val normalizedSeries = normalizeCacheToken(series)
            return normalizedKw.length > MAX_CACHEABLE_KW_LENGTH ||
                normalizedTag.length > MAX_CACHEABLE_TAG_LENGTH ||
                normalizedSeries.length > MAX_CACHEABLE_TAG_LENGTH ||
                normalizedKw.length + normalizedTag.length + normalizedSeries.length > MAX_CACHEABLE_TOTAL_LENGTH
        }

        @JvmStatic
        @JvmOverloads
        fun buildSearchCacheKeyStatic(
            page: Int,
            pageSize: Int,
            sort: PostSearchSortType1,
            kw: String,
            tag: String = "",
            series: String = "",
        ): String {
            val normalizedTag = tag.trim()
            val normalizedSeries = series.trim()
            val base = "page=$page:size=$pageSize:sort=${sort.name}:kw=${toCacheKeyToken(kw)}"
            return if (normalizedTag.isBlank() && normalizedSeries.isBlank()) {
                base
            } else {
                "$base:tag=${toCacheKeyToken(normalizedTag)}:series=${toCacheKeyToken(normalizedSeries)}"
            }
        }

        @JvmStatic
        fun shouldBypassItemsCache(
            page: Int,
            kw: String,
        ): Boolean {
            val normalizedKw = normalizeCacheToken(kw)
            return page > MAX_CACHEABLE_PAGE || normalizedKw.length > MAX_CACHEABLE_KW_LENGTH
        }

        @JvmStatic
        fun isFirstCursorRequest(cursor: String?): Boolean = cursor.isNullOrBlank()

        @JvmStatic
        fun buildBootstrapCacheKey(
            pageSize: Int,
            sort: PostSearchSortType1,
            tag: String,
        ): String = "size=$pageSize:sort=${sort.name}:tag=${toCacheKeyToken(tag)}"

        @JvmStatic
        fun buildSeriesCacheKey(seriesName: String): String {
            val normalized = seriesName.trim()
            val digest = MessageDigest.getInstance("SHA-256").digest(normalized.toByteArray(Charsets.UTF_8))
            return "series:${HexFormat.of().formatHex(digest)}"
        }

        private fun sha256Hex(value: String): String {
            val digest =
                MessageDigest
                    .getInstance("SHA-256")
                    .digest(value.toByteArray(Charsets.UTF_8))
            return HexFormat.of().formatHex(digest, 0, CACHE_KEY_HASH_BYTES)
        }

        // 임의·조정 가능 값: 공개 목록 캐시 키 축약·캐시 허용 범위·로그 절단·백링크 결과 상한이다.
        // 벤치마크 근거가 없으므로 캐시 카디널리티와 응답 크기 추이에 따라 조정할 수 있다.
        private const val CACHE_KEY_DIRECT_MAX_LENGTH = 24
        private const val CACHE_KEY_HASH_BYTES = 12
        private const val MAX_CACHEABLE_PAGE = 10
        private const val MAX_CACHEABLE_KW_LENGTH = 24
        private const val MAX_CACHEABLE_TAG_LENGTH = 24
        private const val MAX_CACHEABLE_TOTAL_LENGTH = 32
        private const val MAX_LOG_FIELD_LENGTH = 240
        private const val MAX_CACHE_KEY_LOG_LENGTH = 120
        private const val MAX_CACHE_VALUE_LOG_LENGTH = 80
        private const val MAX_CURSOR_PAGE_SIZE = 30
        private const val MAX_SITEMAP_LIMIT = 10_000
        private const val WIKILINK_CATALOG_LIMIT = 5_000
        private const val BACKLINK_CANDIDATES_LIMIT = 200
        private const val MAX_BACKLINKS_RESULT = 20

        // 기존 2-인자 역링크 후보 쿼리가 본문을 절삭하는 한계(128 Ki chars, PostSummaryProjectionIntegrationTest 기준)
        private const val LEGACY_BACKLINK_SCAN_CHARS = 131_072

        // 장문 게시글 역링크 스캔 1건당 상한(1 Mi chars, OOM 방지 Fail-Closed)
        private const val BACKLINK_MAX_POST_SCAN_CHARS = PostWikilinkScanner.HARD_MAX_SCAN_CHARS

        // 요청당 역링크 후보 페이지네이션 최대 배치 수 및 누적 스캔 상한(Fail-Closed)
        private const val MAX_BACKLINK_CANDIDATE_BATCHES = 10
        private const val BACKLINK_TOTAL_SCAN_BUDGET_CHARS = 8_388_608

        private const val PUBLIC_SERIES_ARCHIVE_CACHE_KEY = "public"
        private const val PINNED_TAG_KEY = "pinned"

        // 시리즈 아카이브 그룹별 대표 태그 최대 개수(임의 조정 가능)
        private const val MAX_SERIES_ARCHIVE_TAGS = 12
    }
}
