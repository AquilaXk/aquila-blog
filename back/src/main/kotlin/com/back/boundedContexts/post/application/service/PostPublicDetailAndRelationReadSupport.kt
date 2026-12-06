package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.post.application.port.input.PostUseCase
import com.back.boundedContexts.post.dto.AdjacentPostsDto
import com.back.boundedContexts.post.dto.CachedPublicPostSeries
import com.back.boundedContexts.post.dto.PostWithContentDto
import com.back.boundedContexts.post.dto.PublicBacklinkCandidateProjection
import com.back.boundedContexts.post.dto.PublicPostBacklinkItemDto
import com.back.boundedContexts.post.dto.PublicPostBacklinksResBody
import com.back.boundedContexts.post.dto.PublicPostDetailContentCacheDto
import com.back.boundedContexts.post.dto.PublicPostDetailMetaCacheDto
import com.back.boundedContexts.post.dto.PublicPostSeriesResBody
import com.back.boundedContexts.post.dto.PublicSeriesArchiveListResBody
import com.back.global.exception.application.AppException
import com.back.global.exception.application.ErrorCode
import java.time.Instant

/**
 * 공개 게시글 상세·역링크·시리즈·인접 글 읽기의 단일 비행 락과 트랜잭션 외부 캐시 쓰기 경계를 담당한다.
 *
 * DB 읽기 트랜잭션 안에서 락 대기나 Redis 쓰기를 수행하지 않도록 락 -> 캐시 재확인 -> 읽기 트랜잭션 -> 캐시 저장
 * 순서를 강제한다.
 */
internal class PostPublicDetailAndRelationReadSupport(
    private val postUseCase: PostUseCase,
    private val postReadBulkheadService: PostReadBulkheadService,
    private val cacheSupport: PostPublicReadCacheSupport,
    private val feedDtoMapper: PostPublicFeedDtoMapper,
    private val seriesArchiveAssembler: PostPublicSeriesArchiveAssembler,
    private val executeReadOnlyTransaction: (action: () -> Any?) -> Any?,
) {
    private sealed interface DetailDbLoadResult {
        data class NotFound(
            val evictMeta: Boolean,
        ) : DetailDbLoadResult

        data class Loaded(
            val meta: PublicPostDetailMetaCacheDto,
            val metaLoadedFromDb: Boolean,
            val content: PublicPostDetailContentCacheDto,
            val contentLoadedFromDb: Boolean,
        ) : DetailDbLoadResult
    }

    private sealed interface BacklinksDbLoadResult {
        data object NotFound : BacklinksDbLoadResult

        data class Loaded(
            val body: PublicPostBacklinksResBody,
            val newlyLoadedMeta: PublicPostDetailMetaCacheDto?,
        ) : BacklinksDbLoadResult
    }

    private sealed interface AdjacentDbLoadResult {
        data object NotFound : AdjacentDbLoadResult

        data class Loaded(
            val dto: AdjacentPostsDto,
            val newlyLoadedMeta: PublicPostDetailMetaCacheDto?,
        ) : AdjacentDbLoadResult
    }

    private sealed interface SeriesDbLoadResult {
        data object NotFound : SeriesDbLoadResult

        data class NoSeries(
            val loadedMeta: PublicPostDetailMetaCacheDto,
        ) : SeriesDbLoadResult

        data class Loaded(
            val seriesName: String,
            val items: List<com.back.boundedContexts.post.dto.PublicSeriesPostItemDto>,
            val loadedMeta: PublicPostDetailMetaCacheDto,
            val cacheSeries: Boolean,
        ) : SeriesDbLoadResult
    }

    private class BacklinkScanBatchResult(
        val scannedCharsTotal: Int,
        val sawTruncatedCandidate: Boolean,
    )

    @Suppress("UNCHECKED_CAST")
    private fun <T> runReadOnlyTx(action: () -> T): T = executeReadOnlyTransaction { action() } as T

    fun getPublicPostDetail(id: Long): PostWithContentDto =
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

            cacheSupport.withDetailCacheLock(id) {
                if (cacheSupport.isDetailNegativeCached(id)) {
                    throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
                }
                cacheSupport.readCachedPublicPostDetailSnapshot(id)?.let { doubleChecked ->
                    return@withDetailCacheLock doubleChecked.toPostWithContentDto()
                }
                val lockedMeta = cacheSupport.readCachedDetailMeta(id)
                val lockedContent = if (lockedMeta != null) cacheSupport.readCachedDetailContent(id) else null
                if (lockedMeta != null && lockedContent != null) {
                    val merged = lockedMeta.merge(lockedContent)
                    cacheSupport.cachePublicPostDetailSnapshot(id, merged)
                    return@withDetailCacheLock merged
                }

                val dbResult =
                    runReadOnlyTx {
                        val (meta, loadedPost) =
                            if (lockedMeta != null) {
                                lockedMeta to null
                            } else {
                                cacheSupport.loadPublicPostDetailMetaFromDb(
                                    id = id,
                                    findImageMetadataByPostId = postUseCase::findImageMetadataByPostId,
                                    findPublicDetailById = postUseCase::findPublicDetailById,
                                ) ?: return@runReadOnlyTx DetailDbLoadResult.NotFound(evictMeta = false)
                            }
                        val content =
                            lockedContent
                                ?: cacheSupport.loadPublicPostDetailContentFromDb(
                                    id = id,
                                    loadedPost = loadedPost,
                                    findPublicDetailContentById = postUseCase::findPublicDetailContentById,
                                )
                                ?: return@runReadOnlyTx DetailDbLoadResult.NotFound(evictMeta = lockedMeta != null)
                        DetailDbLoadResult.Loaded(
                            meta = meta,
                            metaLoadedFromDb = lockedMeta == null,
                            content = content,
                            contentLoadedFromDb = lockedContent == null,
                        )
                    }

                when (dbResult) {
                    is DetailDbLoadResult.NotFound -> {
                        if (dbResult.evictMeta) {
                            cacheSupport.evictDetailMeta(id)
                        }
                        cacheSupport.markDetailNegativeCache(id)
                        throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
                    }
                    is DetailDbLoadResult.Loaded -> {
                        if (dbResult.metaLoadedFromDb) {
                            cacheSupport.cacheDetailMeta(id, dbResult.meta)
                        }
                        if (dbResult.contentLoadedFromDb) {
                            cacheSupport.cacheDetailContent(id, dbResult.content)
                        }
                        val merged = dbResult.meta.merge(dbResult.content)
                        cacheSupport.cachePublicPostDetailSnapshot(id, merged)
                        merged
                    }
                }
            }
        }

    fun getPublicBacklinks(id: Long): PublicPostBacklinksResBody {
        if (cacheSupport.isDetailNegativeCached(id)) {
            throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
        }
        cacheSupport.readCachedBacklinks(id)?.let { cached ->
            return cached
        }
        return cacheSupport.withSingleFlightLock("backlinks:$id") {
            if (cacheSupport.isDetailNegativeCached(id)) {
                throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
            }
            cacheSupport.readCachedBacklinks(id)?.let { cached ->
                return@withSingleFlightLock cached
            }
            val preloadedMeta = cacheSupport.readCachedDetailMeta(id)
            val dbResult =
                runReadOnlyTx {
                    if (!postUseCase.isPublicDetailReadable(id)) {
                        return@runReadOnlyTx BacklinksDbLoadResult.NotFound
                    }
                    val meta =
                        preloadedMeta
                            ?: cacheSupport
                                .loadPublicPostDetailMetaFromDb(
                                    id = id,
                                    findImageMetadataByPostId = postUseCase::findImageMetadataByPostId,
                                    findPublicDetailById = postUseCase::findPublicDetailById,
                                )?.first
                            ?: return@runReadOnlyTx BacklinksDbLoadResult.NotFound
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
                    BacklinksDbLoadResult.Loaded(
                        body = PublicPostBacklinksResBody(items = backlinks),
                        newlyLoadedMeta = if (preloadedMeta == null) meta else null,
                    )
                }

            when (dbResult) {
                BacklinksDbLoadResult.NotFound -> {
                    cacheSupport.markDetailNegativeCache(id)
                    throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
                }
                is BacklinksDbLoadResult.Loaded -> {
                    dbResult.newlyLoadedMeta?.let { cacheSupport.cacheDetailMeta(id, it) }
                    cacheSupport.cacheBacklinks(id, dbResult.body)
                    dbResult.body
                }
            }
        }
    }

    fun getPostSeries(id: Long): PublicPostSeriesResBody =
        postReadBulkheadService.withExplorePermit {
            if (cacheSupport.isDetailNegativeCached(id)) {
                throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
            }
            val preloadedMeta = cacheSupport.readCachedDetailMeta(id)
            if (preloadedMeta != null) {
                return@withExplorePermit loadSeriesForKnownMeta(preloadedMeta)
            }
            cacheSupport.withSingleFlightLock("series-post:$id") {
                if (cacheSupport.isDetailNegativeCached(id)) {
                    throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
                }
                cacheSupport.readCachedDetailMeta(id)?.let { lockedMeta ->
                    return@withSingleFlightLock loadSeriesForKnownMeta(lockedMeta)
                }
                val dbResult =
                    runReadOnlyTx {
                        val loadedMeta =
                            cacheSupport
                                .loadPublicPostDetailMetaFromDb(
                                    id = id,
                                    findImageMetadataByPostId = postUseCase::findImageMetadataByPostId,
                                    findPublicDetailById = postUseCase::findPublicDetailById,
                                )?.first ?: return@runReadOnlyTx SeriesDbLoadResult.NotFound
                        val seriesName = loadedMeta.seriesName?.trim()?.takeIf { it.isNotEmpty() }
                        if (!loadedMeta.listed || seriesName == null) {
                            return@runReadOnlyTx SeriesDbLoadResult.NoSeries(loadedMeta)
                        }
                        val cachedSeries = cacheSupport.readCachedSeriesPosts(seriesName)
                        if (cachedSeries != null) {
                            return@runReadOnlyTx SeriesDbLoadResult.Loaded(
                                seriesName = seriesName,
                                items = cachedSeries.items,
                                loadedMeta = loadedMeta,
                                cacheSeries = false,
                            )
                        }
                        val items = postUseCase.findPublishedSeriesPosts(seriesName)
                        SeriesDbLoadResult.Loaded(
                            seriesName = seriesName,
                            items = items,
                            loadedMeta = loadedMeta,
                            cacheSeries = true,
                        )
                    }

                when (dbResult) {
                    SeriesDbLoadResult.NotFound -> {
                        cacheSupport.markDetailNegativeCache(id)
                        throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
                    }
                    is SeriesDbLoadResult.NoSeries -> {
                        cacheSupport.cacheDetailMeta(id, dbResult.loadedMeta)
                        PublicPostSeriesResBody(seriesName = null, items = emptyList())
                    }
                    is SeriesDbLoadResult.Loaded -> {
                        cacheSupport.cacheDetailMeta(id, dbResult.loadedMeta)
                        if (dbResult.cacheSeries) {
                            cacheSupport.cacheSeriesPosts(dbResult.seriesName, CachedPublicPostSeries(dbResult.items))
                        }
                        PublicPostSeriesResBody(seriesName = dbResult.seriesName, items = dbResult.items)
                    }
                }
            }
        }

    private fun loadSeriesForKnownMeta(meta: PublicPostDetailMetaCacheDto): PublicPostSeriesResBody {
        val seriesName = meta.seriesName?.trim()?.takeIf { it.isNotEmpty() }
        if (!meta.listed || seriesName == null) {
            return PublicPostSeriesResBody(seriesName = null, items = emptyList())
        }
        cacheSupport.readCachedSeriesPosts(seriesName)?.let { cachedSeries ->
            return PublicPostSeriesResBody(
                seriesName = seriesName,
                items = cachedSeries.items,
            )
        }
        return cacheSupport.withSingleFlightLock("series:${PostPublicReadCacheSupport.buildSeriesCacheKey(seriesName)}") {
            cacheSupport.readCachedSeriesPosts(seriesName)?.let { cachedSeries ->
                return@withSingleFlightLock PublicPostSeriesResBody(
                    seriesName = seriesName,
                    items = cachedSeries.items,
                )
            }
            val items =
                runReadOnlyTx {
                    postUseCase.findPublishedSeriesPosts(seriesName)
                }
            cacheSupport.cacheSeriesPosts(seriesName, CachedPublicPostSeries(items))
            PublicPostSeriesResBody(seriesName = seriesName, items = items)
        }
    }

    fun getPublicSeriesArchive(): PublicSeriesArchiveListResBody =
        postReadBulkheadService.withFeedPermit {
            cacheSupport.readCachedSeriesArchive()?.let { cached ->
                return@withFeedPermit cached
            }
            cacheSupport.withSingleFlightLock("series-archive:public") {
                cacheSupport.readCachedSeriesArchive()?.let { cached ->
                    return@withSingleFlightLock cached
                }
                val body =
                    runReadOnlyTx {
                        val rows = postUseCase.findPublicSeriesArchiveRows()
                        if (rows.isEmpty()) {
                            PublicSeriesArchiveListResBody()
                        } else {
                            val tagsByPostId = postUseCase.findPublicSeriesPostTags()
                            seriesArchiveAssembler.assemble(rows, tagsByPostId)
                        }
                    }
                cacheSupport.cacheSeriesArchive(body)
                body
            }
        }

    fun getAdjacentPosts(id: Long): AdjacentPostsDto =
        postReadBulkheadService.withExplorePermit {
            if (cacheSupport.isDetailNegativeCached(id)) {
                throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
            }
            cacheSupport.readCachedAdjacentPosts(id)?.let { cached ->
                return@withExplorePermit cached
            }
            cacheSupport.withSingleFlightLock("adjacent:$id") {
                if (cacheSupport.isDetailNegativeCached(id)) {
                    throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
                }
                cacheSupport.readCachedAdjacentPosts(id)?.let { cached ->
                    return@withSingleFlightLock cached
                }
                val preloadedMeta = cacheSupport.readCachedDetailMeta(id)
                val dbResult =
                    runReadOnlyTx {
                        if (!postUseCase.isPublicDetailReadable(id)) {
                            return@runReadOnlyTx AdjacentDbLoadResult.NotFound
                        }
                        val meta =
                            preloadedMeta
                                ?: cacheSupport
                                    .loadPublicPostDetailMetaFromDb(
                                        id = id,
                                        findImageMetadataByPostId = postUseCase::findImageMetadataByPostId,
                                        findPublicDetailById = postUseCase::findPublicDetailById,
                                    )?.first
                                ?: return@runReadOnlyTx AdjacentDbLoadResult.NotFound
                        val newlyLoadedMeta = if (preloadedMeta == null) meta else null
                        if (!meta.listed) {
                            return@runReadOnlyTx AdjacentDbLoadResult.Loaded(
                                dto = AdjacentPostsDto(null, null),
                                newlyLoadedMeta = newlyLoadedMeta,
                            )
                        }
                        val (prevPost, nextPost) = postUseCase.findAdjacentPublicPosts(meta.createdAt, meta.id)
                        val result =
                            AdjacentPostsDto(
                                previousPost = prevPost?.let { feedDtoMapper.toFeedPostDto(it, null) },
                                nextPost = nextPost?.let { feedDtoMapper.toFeedPostDto(it, null) },
                            )
                        AdjacentDbLoadResult.Loaded(dto = result, newlyLoadedMeta = newlyLoadedMeta)
                    }

                when (dbResult) {
                    AdjacentDbLoadResult.NotFound -> {
                        cacheSupport.markDetailNegativeCache(id)
                        throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
                    }
                    is AdjacentDbLoadResult.Loaded -> {
                        dbResult.newlyLoadedMeta?.let { cacheSupport.cacheDetailMeta(id, it) }
                        cacheSupport.cacheAdjacentPosts(id, dbResult.dto)
                        dbResult.dto
                    }
                }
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

    companion object {
        // 임의·조정 가능 값: 역링크 후보 배치 크기 및 최대 반환 건수다.
        private const val BACKLINK_CANDIDATES_LIMIT = 200
        private const val MAX_BACKLINKS_RESULT = 20

        // 근거·제약 고정 값: 기존 2-인자 역링크 후보 쿼리가 본문을 절삭하는 한계(128 Ki chars)다.
        private const val LEGACY_BACKLINK_SCAN_CHARS = 131_072

        // 근거·제약 고정 값: 장문 게시글 역링크 스캔 1건당 상한(1 Mi chars, OOM 방지 Fail-Closed)이다.
        private const val BACKLINK_MAX_POST_SCAN_CHARS = PostWikilinkScanner.HARD_MAX_SCAN_CHARS

        // 임의·조정 가능 값: 요청당 역링크 후보 페이지네이션 최대 배치 수 및 누적 스캔 상한(Fail-Closed)이다.
        private const val MAX_BACKLINK_CANDIDATE_BATCHES = 10
        private const val BACKLINK_TOTAL_SCAN_BUDGET_CHARS = 8_388_608
    }
}
