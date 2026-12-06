package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.post.application.port.input.PostPublicReadQueryUseCase
import com.back.boundedContexts.post.application.port.input.PostUseCase
import com.back.boundedContexts.post.application.port.output.PostSlugHistoryRepositoryPort
import com.back.boundedContexts.post.domain.PostSlugPolicy
import com.back.boundedContexts.post.dto.AdjacentPostsDto
import com.back.boundedContexts.post.dto.CachedPublicPostSeries
import com.back.boundedContexts.post.dto.CursorFeedPageDto
import com.back.boundedContexts.post.dto.FeedPostDto
import com.back.boundedContexts.post.dto.PostDto
import com.back.boundedContexts.post.dto.PostSlugResolution
import com.back.boundedContexts.post.dto.PostWithContentDto
import com.back.boundedContexts.post.dto.PublicBacklinkCandidateProjection
import com.back.boundedContexts.post.dto.PublicPostBacklinkItemDto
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
import com.back.standard.dto.page.PagedResult
import com.back.standard.dto.post.type1.PostSearchSortType1
import io.micrometer.core.instrument.MeterRegistry
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.cache.CacheManager
import org.springframework.cache.annotation.Cacheable
import org.springframework.stereotype.Service
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.TransactionDefinition
import org.springframework.transaction.support.TransactionTemplate
import java.time.Clock
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

@Service
class PostPublicReadQueryService(
    private val postUseCase: PostUseCase,
    private val postReadBulkheadService: PostReadBulkheadService,
    cacheManager: CacheManager,
    private val meterRegistry: MeterRegistry? = null,
    @Value("\${custom.post.read.cursor-signing-secret:}") cursorSigningSecret: String,
    @Value("\${custom.post.read.cursor-signing-key-version:}") cursorSigningKeyVersion: String,
    @Value("\${custom.post.read.cursor-previous-signing-secret:}") cursorPreviousSigningSecret: String,
    @Value("\${custom.post.read.cursor-previous-signing-key-version:}") cursorPreviousSigningKeyVersion: String,
    @Value("\${custom.post.read.cursor-previous-expires-at-epoch-seconds:}") cursorPreviousExpiresAtEpochSeconds: String,
    @Value("\${custom.post.read.detail-content-cache-max-chars:120000}") detailContentCacheMaxChars: Int,
    @Value("\${custom.post.read.detail-snapshot-cache-max-chars:180000}") detailSnapshotCacheMaxChars: Int,
    clock: Clock,
    private val transactionManager: PlatformTransactionManager? = null,
    private val postSlugHistoryRepository: PostSlugHistoryRepositoryPort? = null,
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
    private val detailCacheLockRegistry = ConcurrentHashMap<Long, PostPublicReadCacheSupport.DetailCacheLock>()
    private val cacheSupport =
        PostPublicReadCacheSupport(
            cacheManager = cacheManager,
            meterRegistry = meterRegistry,
            detailContentCacheMaxChars = detailContentCacheMaxChars,
            detailSnapshotCacheMaxChars = detailSnapshotCacheMaxChars,
            detailCacheLockRegistry = detailCacheLockRegistry,
            logger = logger,
        )
    private val feedDtoMapper =
        PostPublicFeedDtoMapper(
            cursorCodec = cursorCodec,
            meterRegistry = meterRegistry,
            logger = logger,
        )
    private val seriesArchiveAssembler = PostPublicSeriesArchiveAssembler()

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
                    feedDtoMapper.toFeedPostDtoPage(
                        postUseCase.findPagedByKw("", sort, page, pageSize),
                        emptyMap(),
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
                    feedDtoMapper.toCursorFeedPageDto(rows, safePageSize, safeSort)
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
            postReadBulkheadService.withExplorePermit {
                executeReadOnlyTransaction {
                    val postPage =
                        if (normalizedTag.isBlank()) {
                            postUseCase.findPagedByKw(normalizedKw, sort, page, pageSize)
                        } else {
                            postUseCase.findPagedByKwAndTag(normalizedKw, normalizedTag, sort, page, pageSize)
                        }
                    feedDtoMapper.toFeedPostDtoPage(postPage, emptyMap())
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
                    feedDtoMapper.toCursorFeedPageDto(rows, safePageSize, safeSort)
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
                val bypass = shouldBypassSearchFacetsCache(kw, tag, series)
                val cacheKey =
                    if (!bypass) PostPublicReadCacheSupport.buildSearchFacetsCacheKey(kw, tag, series) else null
                if (cacheKey != null) {
                    cacheSupport.readCachedSearchFacets(cacheKey)?.let { cached ->
                        return@withSearchPermit cached
                    }
                }
                val loaded =
                    executeReadOnlyTransaction {
                        postUseCase.findPublicSearchFacets(kw, tag, series)
                    }
                if (cacheKey != null) {
                    cacheSupport.cacheSearchFacets(cacheKey, loaded)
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
                if (cacheSupport.isSearchNegativeCached(page, pageSize, sort, kw, normalizedTag, normalizedSeries)) {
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
                        loadedPage to feedDtoMapper.toFeedPostDtoPage(loadedPage, snippetsByPostId)
                    }
                cacheSupport.recordSearchNegativeResult(
                    page = page,
                    pageSize = pageSize,
                    sort = sort,
                    kw = kw,
                    tag = normalizedTag,
                    series = normalizedSeries,
                    isResultEmpty = postPage.content.isEmpty(),
                )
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
                if (cacheSupport.isDetailNegativeCached(id)) {
                    throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
                }
                cacheSupport.readCachedPublicPostDetailSnapshot(id)?.let { cachedSnapshot ->
                    return@withDetailPermit cachedSnapshot.toPostWithContentDto()
                }
                val preloadedMeta = cacheSupport.readCachedDetailMeta(id)
                val preloadedContent = if (preloadedMeta != null) cacheSupport.readCachedDetailContent(id) else null
                if (preloadedMeta != null && preloadedContent != null) {
                    val merged = preloadedMeta.merge(preloadedContent)
                    cacheSupport.cachePublicPostDetailSnapshot(id, merged)
                    return@withDetailPermit merged
                }

                executeReadOnlyTransaction {
                    cacheSupport.withDetailCacheLock(id) {
                        val doubleChecked = cacheSupport.readCachedPublicPostDetailSnapshot(id)
                        if (doubleChecked != null) {
                            return@withDetailCacheLock doubleChecked.toPostWithContentDto()
                        }

                        val (meta, loadedPost) =
                            cacheSupport.getOrLoadPublicPostDetailMeta(
                                id = id,
                                findPublicDetailById = postUseCase::findPublicDetailById,
                                findImageMetadataByPostId = postUseCase::findImageMetadataByPostId,
                            )
                        val content =
                            cacheSupport.getOrLoadPublicPostDetailContent(
                                id = id,
                                loadedPost = loadedPost,
                                findPublicDetailContentById = postUseCase::findPublicDetailContentById,
                            )
                        val merged = meta.merge(content)
                        cacheSupport.cachePublicPostDetailSnapshot(id, merged)
                        merged
                    }
                }
            }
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
                        ).mapNotNull { post -> feedDtoMapper.toFeedPostDto(post, null) }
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
                        feedDtoMapper.toCursorFeedPageDto(rows, safePageSize, safeSort)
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
        cacheSupport.readCachedSitemap(cacheKey)?.let { cached ->
            return cached
        }
        val body = executePublicSitemap(limit = validLimit, cursorAfterId = afterId)
        cacheSupport.cacheSitemap(cacheKey, body)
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
            if (cacheSupport.isDetailNegativeCached(id)) {
                throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
            }
            cacheSupport.readCachedBacklinks(id)?.let { cached ->
                return@runReadQuery cached
            }
            executeReadOnlyTransaction {
                if (!postUseCase.isPublicDetailReadable(id)) {
                    cacheSupport.markDetailNegativeCache(id)
                    throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
                }
                cacheSupport.readCachedBacklinks(id)?.let { cached ->
                    return@executeReadOnlyTransaction cached
                }
                val (meta, _) =
                    cacheSupport.getOrLoadPublicPostDetailMeta(
                        id = id,
                        findPublicDetailById = postUseCase::findPublicDetailById,
                        findImageMetadataByPostId = postUseCase::findImageMetadataByPostId,
                    )
                val normalizedTargetTitle = PostWikilinkScanner.normalizeTargetKey(meta.title)
                val batch0 =
                    postReadBulkheadService.withExplorePermit {
                        postUseCase.findPublicBacklinkCandidates(id, BACKLINK_CANDIDATES_LIMIT)
                    }
                val matchedById = LinkedHashMap<Long, PublicPostBacklinkItemDto>()
                val batch0Result =
                    scanBacklinkCandidatesBatch(
                        candidates = batch0,
                        targetPostId = id,
                        normalizedTargetTitle = normalizedTargetTitle,
                        matchedById = matchedById,
                        initialScannedCharsTotal = 0,
                    )
                var scannedCharsTotal = batch0Result.scannedCharsTotal
                val needsDeepNarrowedScan =
                    matchedById.size < MAX_BACKLINKS_RESULT &&
                        scannedCharsTotal < BACKLINK_TOTAL_SCAN_BUDGET_CHARS &&
                        (batch0.size >= BACKLINK_CANDIDATES_LIMIT || batch0Result.sawTruncatedCandidate)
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
                        scannedCharsTotal =
                            scanBacklinkCandidatesBatch(
                                candidates = narrowedBatch,
                                targetPostId = id,
                                normalizedTargetTitle = normalizedTargetTitle,
                                matchedById = matchedById,
                                initialScannedCharsTotal = scannedCharsTotal,
                            ).scannedCharsTotal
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
                cacheSupport.cacheBacklinks(id, body)
                body
            }
        }

    private fun scanBacklinkCandidatesBatch(
        candidates: List<PublicBacklinkCandidateProjection>,
        targetPostId: Long,
        normalizedTargetTitle: String,
        matchedById: LinkedHashMap<Long, PublicPostBacklinkItemDto>,
        initialScannedCharsTotal: Int,
    ): BacklinkScanBatchResult {
        var scannedCharsTotal = initialScannedCharsTotal
        var sawTruncatedCandidate = false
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
                    targetPostId = targetPostId,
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
                        slug = candidate.slug,
                    )
            }
        }
        return BacklinkScanBatchResult(
            scannedCharsTotal = scannedCharsTotal,
            sawTruncatedCandidate = sawTruncatedCandidate,
        )
    }

    private class BacklinkScanBatchResult(
        val scannedCharsTotal: Int,
        val sawTruncatedCandidate: Boolean,
    )

    override fun getPostSeries(id: Long): PublicPostSeriesResBody =
        runReadQuery("series", "id=$id") {
            postReadBulkheadService.withExplorePermit {
                if (cacheSupport.isDetailNegativeCached(id)) {
                    throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
                }
                val preloadedMeta = cacheSupport.readCachedDetailMeta(id)
                if (preloadedMeta != null) {
                    val cachedSeriesName = preloadedMeta.seriesName?.trim()?.takeIf { it.isNotEmpty() }
                    if (!preloadedMeta.listed || cachedSeriesName == null) {
                        return@withExplorePermit PublicPostSeriesResBody(seriesName = null, items = emptyList())
                    }
                    cacheSupport.readCachedSeriesPosts(cachedSeriesName)?.let { cachedSeries ->
                        return@withExplorePermit PublicPostSeriesResBody(
                            seriesName = cachedSeriesName,
                            items = cachedSeries.items,
                        )
                    }
                }
                executeReadOnlyTransaction {
                    val meta =
                        preloadedMeta
                            ?: run {
                                val (loadedMeta, _) =
                                    cacheSupport.getOrLoadPublicPostDetailMeta(
                                        id = id,
                                        findPublicDetailById = postUseCase::findPublicDetailById,
                                        findImageMetadataByPostId = postUseCase::findImageMetadataByPostId,
                                    )
                                loadedMeta
                            }
                    val seriesName = meta.seriesName?.trim()?.takeIf { it.isNotEmpty() }
                    if (!meta.listed || seriesName == null) {
                        return@executeReadOnlyTransaction PublicPostSeriesResBody(seriesName = null, items = emptyList())
                    }
                    cacheSupport.readCachedSeriesPosts(seriesName)?.let { cachedSeries ->
                        return@executeReadOnlyTransaction PublicPostSeriesResBody(
                            seriesName = seriesName,
                            items = cachedSeries.items,
                        )
                    }
                    val items = postUseCase.findPublishedSeriesPosts(seriesName)
                    cacheSupport.cacheSeriesPosts(seriesName, CachedPublicPostSeries(items))
                    PublicPostSeriesResBody(seriesName = seriesName, items = items)
                }
            }
        }

    override fun getPublicSeriesArchive(): PublicSeriesArchiveListResBody =
        runReadQuery("series-archive", "public=true") {
            postReadBulkheadService.withFeedPermit {
                cacheSupport.readCachedSeriesArchive()?.let { cached ->
                    return@withFeedPermit cached
                }
                executeReadOnlyTransaction {
                    cacheSupport.readCachedSeriesArchive()?.let { cached ->
                        return@executeReadOnlyTransaction cached
                    }
                    val rows = postUseCase.findPublicSeriesArchiveRows()
                    val body =
                        if (rows.isEmpty()) {
                            PublicSeriesArchiveListResBody()
                        } else {
                            val tagsByPostId = postUseCase.findPublicSeriesPostTags()
                            seriesArchiveAssembler.assemble(rows, tagsByPostId)
                        }
                    cacheSupport.cacheSeriesArchive(body)
                    body
                }
            }
        }

    override fun getAdjacentPosts(id: Long): AdjacentPostsDto =
        runReadQuery("adjacent", "id=$id") {
            postReadBulkheadService.withExplorePermit {
                if (cacheSupport.isDetailNegativeCached(id)) {
                    throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
                }
                cacheSupport.readCachedAdjacentPosts(id)?.let { cached ->
                    return@withExplorePermit cached
                }
                executeReadOnlyTransaction {
                    if (!postUseCase.isPublicDetailReadable(id)) {
                        cacheSupport.markDetailNegativeCache(id)
                        throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
                    }
                    cacheSupport.readCachedAdjacentPosts(id)?.let { cached ->
                        return@executeReadOnlyTransaction cached
                    }

                    val (meta, _) =
                        cacheSupport.getOrLoadPublicPostDetailMeta(
                            id = id,
                            findPublicDetailById = postUseCase::findPublicDetailById,
                            findImageMetadataByPostId = postUseCase::findImageMetadataByPostId,
                        )
                    if (!meta.listed) {
                        val empty = AdjacentPostsDto(null, null)
                        cacheSupport.cacheAdjacentPosts(id, empty)
                        return@executeReadOnlyTransaction empty
                    }

                    val (prevPost, nextPost) = postUseCase.findAdjacentPublicPosts(meta.createdAt, meta.id)
                    val result =
                        AdjacentPostsDto(
                            previousPost = prevPost?.let { feedDtoMapper.toFeedPostDto(it, null) },
                            nextPost = nextPost?.let { feedDtoMapper.toFeedPostDto(it, null) },
                        )
                    cacheSupport.cacheAdjacentPosts(id, result)
                    result
                }
            }
        }

    override fun resolvePublicPostSlug(rawSlug: String): PostSlugResolution {
        val normalizedSlug = PostSlugPolicy.normalizeRequestSlug(rawSlug)
        if (!PostSlugPolicy.isValidCanonicalSlug(normalizedSlug)) {
            return PostSlugResolution.NotFound
        }
        return runReadQuery("slug_resolve", "slug=${normalizedSlug.take(40)}") {
            postReadBulkheadService.withDetailPermit {
                cacheSupport.readCachedSlugResolution(normalizedSlug)?.let { cached ->
                    return@withDetailPermit cached
                }
                val resolved =
                    executeReadOnlyTransaction {
                        cacheSupport.readCachedSlugResolution(normalizedSlug)
                            ?: postSlugHistoryRepository?.resolvePublicSlug(normalizedSlug)
                            ?: PostSlugResolution.NotFound
                    }
                cacheSupport.cacheSlugResolution(normalizedSlug, resolved)
                resolved
            }
        }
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

    companion object {
        @JvmStatic
        fun normalizeCacheToken(raw: String): String = PostPublicReadCacheSupport.normalizeCacheToken(raw)

        @JvmStatic
        fun toCacheKeyToken(raw: String): String = PostPublicReadCacheSupport.toCacheKeyToken(raw)

        @JvmStatic
        fun shouldBypassExploreCache(
            page: Int,
            kw: String,
            tag: String,
        ): Boolean = PostPublicReadCacheSupport.shouldBypassExploreCache(page, kw, tag)

        @JvmStatic
        @JvmOverloads
        fun shouldBypassSearchCache(
            page: Int,
            kw: String,
            tag: String = "",
            series: String = "",
        ): Boolean = PostPublicReadCacheSupport.shouldBypassSearchCache(page, kw, tag, series)

        @JvmStatic
        @JvmOverloads
        fun shouldBypassSearchFacetsCache(
            kw: String,
            tag: String = "",
            series: String = "",
        ): Boolean = PostPublicReadCacheSupport.shouldBypassSearchFacetsCache(kw, tag, series)

        @JvmStatic
        @JvmOverloads
        fun buildSearchCacheKeyStatic(
            page: Int,
            pageSize: Int,
            sort: PostSearchSortType1,
            kw: String,
            tag: String = "",
            series: String = "",
        ): String = PostPublicReadCacheSupport.buildSearchCacheKeyStatic(page, pageSize, sort, kw, tag, series)

        @JvmStatic
        fun shouldBypassItemsCache(
            page: Int,
            kw: String,
        ): Boolean = PostPublicReadCacheSupport.shouldBypassItemsCache(page, kw)

        @JvmStatic
        fun isFirstCursorRequest(cursor: String?): Boolean = PostPublicReadCacheSupport.isFirstCursorRequest(cursor)

        @JvmStatic
        fun buildBootstrapCacheKey(
            pageSize: Int,
            sort: PostSearchSortType1,
            tag: String,
        ): String = PostPublicReadCacheSupport.buildBootstrapCacheKey(pageSize, sort, tag)

        @JvmStatic
        fun buildSeriesCacheKey(seriesName: String): String = PostPublicReadCacheSupport.buildSeriesCacheKey(seriesName)

        // 임의·조정 가능 값: 공개 조회 로그 절단·커서 페이지 크기·사이트맵/위키링크/백링크 스캔 상한이다.
        private const val MAX_LOG_FIELD_LENGTH = 240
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
    }
}
