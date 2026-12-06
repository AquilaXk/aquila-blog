package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.dto.AdjacentPostsDto
import com.back.boundedContexts.post.dto.CachedPublicPostSeries
import com.back.boundedContexts.post.dto.PostImageMetadataDto
import com.back.boundedContexts.post.dto.PostPreviewExtractor
import com.back.boundedContexts.post.dto.PostSlugResolution
import com.back.boundedContexts.post.dto.PostSlugResolveCacheDto
import com.back.boundedContexts.post.dto.PostWithContentDto
import com.back.boundedContexts.post.dto.PublicPostBacklinksResBody
import com.back.boundedContexts.post.dto.PublicPostDetailContentCacheDto
import com.back.boundedContexts.post.dto.PublicPostDetailMetaCacheDto
import com.back.boundedContexts.post.dto.PublicPostDetailSnapshotCacheDto
import com.back.boundedContexts.post.dto.PublicSearchFacetsResBody
import com.back.boundedContexts.post.dto.PublicSeriesArchiveListResBody
import com.back.boundedContexts.post.dto.PublicSitemapPostsResBody
import com.back.global.exception.application.AppException
import com.back.global.exception.application.ErrorCode
import com.back.standard.dto.post.type1.PostSearchSortType1
import io.micrometer.core.instrument.MeterRegistry
import io.micrometer.core.instrument.Tag
import org.slf4j.Logger
import org.springframework.cache.CacheManager
import java.security.MessageDigest
import java.util.HexFormat
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.max

/**
 * 공개 읽기 엔드포인트의 캐시 직렬화·역직렬화 방어, 음수 캐시 센티널 검증, 상세 단일 비행 락 및 캐시 메트릭 관리.
 */
internal class PostPublicReadCacheSupport(
    private val cacheManager: CacheManager,
    private val meterRegistry: MeterRegistry?,
    detailContentCacheMaxChars: Int,
    detailSnapshotCacheMaxChars: Int,
    private val detailCacheLockRegistry: ConcurrentHashMap<Long, DetailCacheLock>,
    private val logger: Logger,
) {
    class DetailCacheLock {
        @JvmField
        var waiters: Int = 0
    }

    private val detailContentCacheLimit = detailContentCacheMaxChars.coerceAtLeast(2_048)
    private val detailSnapshotCacheLimit = detailSnapshotCacheMaxChars.coerceAtLeast(detailContentCacheLimit)
    private val cachePayloadMaxBytes = ConcurrentHashMap<String, AtomicLong>()
    private val singleFlightLockRegistry = ConcurrentHashMap<String, DetailCacheLock>()

    fun <T> withDetailCacheLock(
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

    fun <T> withSingleFlightLock(
        key: String,
        supplier: () -> T,
    ): T {
        val lock =
            singleFlightLockRegistry.compute(key) { _, existing ->
                (existing ?: DetailCacheLock()).also { it.waiters += 1 }
            }!!
        return try {
            synchronized(lock) {
                supplier()
            }
        } finally {
            singleFlightLockRegistry.computeIfPresent(key) { _, current ->
                current.waiters -= 1
                if (current.waiters <= 0) null else current
            }
        }
    }

    fun readCachedPublicPostDetailSnapshot(id: Long): PublicPostDetailSnapshotCacheDto? =
        readTypedCacheValue(
            cacheName = PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT,
            key = id,
            type = PublicPostDetailSnapshotCacheDto::class.java,
            logLabel = "detail_snapshot",
        )

    fun cachePublicPostDetailSnapshot(
        id: Long,
        detail: PostWithContentDto,
    ) {
        if (!shouldCacheDetailSnapshot(detail)) {
            recordCacheResult(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, "skip_large")
            return
        }
        writeCacheValue(
            cacheName = PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT,
            key = id,
            value = PublicPostDetailSnapshotCacheDto.from(detail),
            payloadBytes = estimateDetailSnapshotPayloadSize(detail),
        )
    }

    fun readCachedDetailMeta(id: Long): PublicPostDetailMetaCacheDto? =
        readTypedCacheValue(
            cacheName = PostQueryCacheNames.DETAIL_PUBLIC_META,
            key = id,
            type = PublicPostDetailMetaCacheDto::class.java,
            logLabel = "detail_meta",
        )

    fun readCachedDetailContent(id: Long): PublicPostDetailContentCacheDto? =
        readTypedCacheValue(
            cacheName = PostQueryCacheNames.DETAIL_PUBLIC_CONTENT,
            key = id,
            type = PublicPostDetailContentCacheDto::class.java,
            logLabel = "detail_content",
        )

    fun cacheDetailMeta(
        id: Long,
        meta: PublicPostDetailMetaCacheDto,
    ) {
        writeCacheValue(
            cacheName = PostQueryCacheNames.DETAIL_PUBLIC_META,
            key = id,
            value = meta,
            payloadBytes = estimateDetailMetaPayloadSize(meta),
        )
    }

    fun evictDetailMeta(id: Long) {
        runCatching {
            cacheManager.getCache(PostQueryCacheNames.DETAIL_PUBLIC_META)?.evict(id)
        }
    }

    fun cacheDetailContent(
        id: Long,
        content: PublicPostDetailContentCacheDto,
    ) {
        if (shouldCacheDetailContent(content)) {
            writeCacheValue(
                cacheName = PostQueryCacheNames.DETAIL_PUBLIC_CONTENT,
                key = id,
                value = content,
                payloadBytes = content.content.length + (content.contentHtml?.length ?: 0),
            )
        } else {
            recordCacheResult(PostQueryCacheNames.DETAIL_PUBLIC_CONTENT, "skip_large")
        }
    }

    fun loadPublicPostDetailMetaFromDb(
        id: Long,
        findImageMetadataByPostId: (Long, String?) -> Map<String, PostImageMetadataDto>,
        findPublicDetailById: (Long) -> Post?,
    ): Pair<PublicPostDetailMetaCacheDto, Post>? {
        val post = findPublicDetailById(id) ?: return null
        post.checkActorCanRead(null)
        val effectiveThumbnail = post.thumbnail ?: PostPreviewExtractor.extractThumbnail(post.content)
        val imageMetadata = findImageMetadataByPostId(post.id, effectiveThumbnail)
        return PublicPostDetailMetaCacheDto.from(post, imageMetadata) to post
    }

    fun loadPublicPostDetailContentFromDb(
        id: Long,
        loadedPost: Post?,
        findPublicDetailContentById: (Long) -> PublicPostDetailContentCacheDto?,
    ): PublicPostDetailContentCacheDto? =
        if (loadedPost != null) {
            PublicPostDetailContentCacheDto.from(loadedPost)
        } else {
            findPublicDetailContentById(id)
        }

    fun getOrLoadPublicPostDetailMeta(
        id: Long,
        findPublicDetailById: (Long) -> Post?,
    ): Pair<PublicPostDetailMetaCacheDto, Post?> =
        getOrLoadPublicPostDetailMeta(
            id = id,
            findImageMetadataByPostId = { _, _ -> emptyMap() },
            findPublicDetailById = findPublicDetailById,
        )

    fun getOrLoadPublicPostDetailMeta(
        id: Long,
        findImageMetadataByPostId: (Long, String?) -> Map<String, PostImageMetadataDto>,
        findPublicDetailById: (Long) -> Post?,
    ): Pair<PublicPostDetailMetaCacheDto, Post?> {
        val cached = readCachedDetailMeta(id)
        if (cached != null) {
            return cached to null
        }

        val (loaded, post) =
            loadPublicPostDetailMetaFromDb(
                id = id,
                findImageMetadataByPostId = findImageMetadataByPostId,
                findPublicDetailById = findPublicDetailById,
            ) ?: run {
                markDetailNegativeCache(id)
                throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
            }
        cacheDetailMeta(id, loaded)
        return loaded to post
    }

    fun getOrLoadPublicPostDetailContent(
        id: Long,
        loadedPost: Post?,
        findPublicDetailContentById: (Long) -> PublicPostDetailContentCacheDto?,
    ): PublicPostDetailContentCacheDto {
        val cached = readCachedDetailContent(id)
        if (cached != null) {
            return cached
        }

        val loaded =
            loadPublicPostDetailContentFromDb(
                id = id,
                loadedPost = loadedPost,
                findPublicDetailContentById = findPublicDetailContentById,
            ) ?: run {
                evictDetailMeta(id)
                markDetailNegativeCache(id)
                throw AppException(ErrorCode.NOT_FOUND, "존재하지 않는 글입니다.")
            }

        cacheDetailContent(id, loaded)
        return loaded
    }

    fun readCachedSearchFacets(key: String): PublicSearchFacetsResBody? =
        readTypedCacheValue(
            cacheName = PostQueryCacheNames.SEARCH_FACETS,
            key = key,
            type = PublicSearchFacetsResBody::class.java,
            logLabel = "search_facets",
        )

    fun cacheSearchFacets(
        key: String,
        body: PublicSearchFacetsResBody,
    ) {
        writeCacheValue(
            cacheName = PostQueryCacheNames.SEARCH_FACETS,
            key = key,
            value = body,
            payloadBytes = null,
        )
    }

    fun readCachedSitemap(key: Any): PublicSitemapPostsResBody? =
        readTypedCacheValue(
            cacheName = PostQueryCacheNames.SITEMAP,
            key = key,
            type = PublicSitemapPostsResBody::class.java,
            logLabel = "sitemap",
        )

    fun cacheSitemap(
        key: Any,
        body: PublicSitemapPostsResBody,
    ) {
        writeCacheValue(
            cacheName = PostQueryCacheNames.SITEMAP,
            key = key,
            value = body,
            payloadBytes = null,
        )
    }

    fun readCachedSeriesArchive(): PublicSeriesArchiveListResBody? =
        readTypedCacheValue(
            cacheName = PostQueryCacheNames.SERIES_LIST,
            key = PUBLIC_SERIES_ARCHIVE_CACHE_KEY,
            type = PublicSeriesArchiveListResBody::class.java,
            logLabel = "series_archive",
        )

    fun cacheSeriesArchive(body: PublicSeriesArchiveListResBody) {
        writeCacheValue(
            cacheName = PostQueryCacheNames.SERIES_LIST,
            key = PUBLIC_SERIES_ARCHIVE_CACHE_KEY,
            value = body,
            payloadBytes = null,
        )
    }

    fun readCachedSeriesPosts(seriesName: String): CachedPublicPostSeries? =
        readTypedCacheValue(
            cacheName = PostQueryCacheNames.SERIES,
            key = buildSeriesCacheKey(seriesName),
            type = CachedPublicPostSeries::class.java,
            logLabel = "series",
        )

    fun cacheSeriesPosts(
        seriesName: String,
        body: CachedPublicPostSeries,
    ) {
        writeCacheValue(
            cacheName = PostQueryCacheNames.SERIES,
            key = buildSeriesCacheKey(seriesName),
            value = body,
            payloadBytes = body.items.sumOf { item -> item.title.length + 48 } + 32,
        )
    }

    fun readCachedBacklinks(id: Long): PublicPostBacklinksResBody? =
        readTypedCacheValue(
            cacheName = PostQueryCacheNames.BACKLINKS,
            key = id,
            type = PublicPostBacklinksResBody::class.java,
            logLabel = "backlinks",
        )

    fun cacheBacklinks(
        id: Long,
        body: PublicPostBacklinksResBody,
    ) {
        writeCacheValue(
            cacheName = PostQueryCacheNames.BACKLINKS,
            key = id,
            value = body,
            payloadBytes = body.items.sumOf { item -> item.title.length + item.summary.length + 64 } + 64,
        )
    }

    fun readCachedAdjacentPosts(id: Long): AdjacentPostsDto? =
        readTypedCacheValue(
            cacheName = PostQueryCacheNames.ADJACENT_POSTS,
            key = id,
            type = AdjacentPostsDto::class.java,
            logLabel = "adjacent",
        )

    fun readCachedSlugResolution(normalizedSlug: String): PostSlugResolution? =
        readTypedCacheValue(
            cacheName = PostQueryCacheNames.SLUG_RESOLVE,
            key = normalizedSlug,
            type = PostSlugResolveCacheDto::class.java,
            logLabel = "slug-resolve",
        )?.toResolution()

    fun cacheSlugResolution(
        normalizedSlug: String,
        resolution: PostSlugResolution,
    ) {
        val entry = PostSlugResolveCacheDto.from(resolution)
        writeCacheValue(
            cacheName = PostQueryCacheNames.SLUG_RESOLVE,
            key = normalizedSlug,
            value = entry,
            payloadBytes = 48 + (entry.targetSlug?.length ?: 0),
        )
    }

    fun cacheAdjacentPosts(
        id: Long,
        dto: AdjacentPostsDto,
    ) {
        writeCacheValue(
            cacheName = PostQueryCacheNames.ADJACENT_POSTS,
            key = id,
            value = dto,
            payloadBytes = estimateAdjacentPayloadSize(dto),
        )
    }

    fun isDetailNegativeCached(id: Long): Boolean {
        val cached =
            readNegativeCacheFlag(
                cacheName = PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE,
                cacheKey = id,
            )
        recordCacheResult(PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE, if (cached) "hit" else "miss")
        return cached
    }

    fun markDetailNegativeCache(id: Long) {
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

    fun isSearchNegativeCached(
        page: Int,
        pageSize: Int,
        sort: PostSearchSortType1,
        kw: String,
        tag: String,
        series: String,
    ): Boolean {
        if (!shouldCacheSearchNegative(page, kw, tag, series)) return false
        val cacheKey = buildSearchCacheKeyStatic(page, pageSize, sort, kw, tag, series)
        val cached =
            readNegativeCacheFlag(
                cacheName = PostQueryCacheNames.SEARCH_NEGATIVE,
                cacheKey = cacheKey,
            )
        recordCacheResult(PostQueryCacheNames.SEARCH_NEGATIVE, if (cached) "hit" else "miss")
        return cached
    }

    fun recordSearchNegativeResult(
        page: Int,
        pageSize: Int,
        sort: PostSearchSortType1,
        kw: String,
        tag: String,
        series: String,
        isResultEmpty: Boolean,
    ) {
        val negCacheKey = buildSearchCacheKeyStatic(page, pageSize, sort, kw, tag, series)
        if (shouldCacheSearchNegative(page, kw, tag, series) && isResultEmpty) {
            val written =
                recordCacheWriteFailureSafe(PostQueryCacheNames.SEARCH_NEGATIVE, "put") {
                    cacheManager
                        .getCache(PostQueryCacheNames.SEARCH_NEGATIVE)
                        ?.put(negCacheKey, true)
                }
            if (written) recordCacheResult(PostQueryCacheNames.SEARCH_NEGATIVE, "put")
        } else if (!isResultEmpty) {
            recordCacheWriteFailureSafe(PostQueryCacheNames.SEARCH_NEGATIVE, "evict") {
                cacheManager
                    .getCache(PostQueryCacheNames.SEARCH_NEGATIVE)
                    ?.evict(negCacheKey)
            }
        }
    }

    private fun shouldCacheSearchNegative(
        page: Int,
        kw: String,
        tag: String,
        series: String,
    ): Boolean = page == 1 && !shouldBypassSearchCache(page, kw, tag, series)

    private fun <T : Any> readTypedCacheValue(
        cacheName: String,
        key: Any,
        type: Class<T>,
        logLabel: String,
    ): T? {
        val cache = cacheManager.getCache(cacheName) ?: return null
        return try {
            val cached = cache.get(key, type)
            recordCacheResult(cacheName, if (cached != null) "hit" else "miss")
            cached
        } catch (exception: RuntimeException) {
            logger.warn(
                "{}_cache_read_failed cache={} key={} -> evict",
                logLabel,
                cacheName,
                sanitizeLogField(key.toString(), MAX_CACHE_KEY_LOG_LENGTH),
                exception,
            )
            runCatching { cache.evict(key) }
            recordCacheResult(cacheName, "evict_error")
            null
        }
    }

    private fun writeCacheValue(
        cacheName: String,
        key: Any,
        value: Any,
        payloadBytes: Int?,
    ) {
        val cache = cacheManager.getCache(cacheName) ?: return
        val written =
            recordCacheWriteFailureSafe(cacheName, "put") {
                cache.put(key, value)
            }
        if (!written) return
        recordCacheResult(cacheName, "put")
        if (payloadBytes != null) {
            recordCachePayloadSize(cacheName, payloadBytes)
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

    private fun shouldCacheDetailContent(content: PublicPostDetailContentCacheDto): Boolean {
        val plainLength = content.content.length
        val htmlLength = content.contentHtml?.length ?: 0
        return plainLength + htmlLength <= detailContentCacheLimit
    }

    private fun shouldCacheDetailSnapshot(detail: PostWithContentDto): Boolean =
        estimateDetailSnapshotPayloadSize(detail) <= detailSnapshotCacheLimit

    private fun estimateAdjacentPayloadSize(dto: AdjacentPostsDto): Int {
        var size = 64
        dto.previousPost?.let { size += it.title.length + it.summary.length + 128 }
        dto.nextPost?.let { size += it.title.length + it.summary.length + 128 }
        return size
    }

    private fun estimateDetailMetaPayloadSize(meta: PublicPostDetailMetaCacheDto): Int =
        meta.title.length +
            meta.authorName.length +
            meta.authorProfileImageUrl.length +
            (meta.slug?.length ?: 0) +
            estimateImageMetadataPayloadSize(meta.imageMetadata) +
            128

    private fun estimateDetailSnapshotPayloadSize(detail: PostWithContentDto): Int =
        detail.title.length +
            detail.authorName.length +
            detail.authorProfileImageUrl.length +
            (detail.slug?.length ?: 0) +
            detail.content.length +
            (detail.contentHtml?.length ?: 0) +
            estimateImageMetadataPayloadSize(detail.imageMetadata) +
            256

    private fun estimateImageMetadataPayloadSize(imageMetadata: Map<String, PostImageMetadataDto>): Int =
        imageMetadata.entries.sumOf { (key, metadata) ->
            key.length + (metadata.thumbHash?.length ?: 0) + 32
        }

    companion object {
        private val WHITESPACE_REGEX = Regex("\\s+")

        // 임의·조정 가능 값: 공개 목록 캐시 키 축약·캐시 허용 범위·로그 절단 상한이다.
        private const val CACHE_KEY_DIRECT_MAX_LENGTH = 24
        private const val CACHE_KEY_HASH_BYTES = 12
        private const val MAX_CACHEABLE_PAGE = 10
        private const val MAX_CACHEABLE_KW_LENGTH = 24
        private const val MAX_CACHEABLE_TAG_LENGTH = 24
        private const val MAX_CACHEABLE_TOTAL_LENGTH = 32
        private const val MAX_CACHE_KEY_LOG_LENGTH = 120
        private const val MAX_CACHE_VALUE_LOG_LENGTH = 80
        private const val PUBLIC_SERIES_ARCHIVE_CACHE_KEY = "public"

        fun normalizeCacheToken(raw: String): String =
            raw
                .trim()
                .replace(WHITESPACE_REGEX, " ")
                .lowercase()

        fun toCacheKeyToken(raw: String): String {
            val normalized = normalizeCacheToken(raw)
            if (normalized.isBlank()) return "_"
            if (normalized.length <= CACHE_KEY_DIRECT_MAX_LENGTH) return normalized
            return "__h:${sha256Hex(normalized)}"
        }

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

        fun shouldBypassSearchCache(
            page: Int,
            kw: String,
            tag: String,
            series: String,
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

        fun shouldBypassSearchFacetsCache(
            kw: String,
            tag: String,
            series: String,
        ): Boolean {
            val normalizedKw = normalizeCacheToken(kw)
            val normalizedTag = normalizeCacheToken(tag)
            val normalizedSeries = normalizeCacheToken(series)
            return normalizedKw.length > MAX_CACHEABLE_KW_LENGTH ||
                normalizedTag.length > MAX_CACHEABLE_TAG_LENGTH ||
                normalizedSeries.length > MAX_CACHEABLE_TAG_LENGTH ||
                normalizedKw.length + normalizedTag.length + normalizedSeries.length > MAX_CACHEABLE_TOTAL_LENGTH
        }

        fun buildSearchCacheKeyStatic(
            page: Int,
            pageSize: Int,
            sort: PostSearchSortType1,
            kw: String,
            tag: String,
            series: String,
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

        fun buildSearchFacetsCacheKey(
            kw: String,
            tag: String,
            series: String,
        ): String = "facets:kw=${toCacheKeyToken(kw)}:tag=${toCacheKeyToken(tag)}:series=${toCacheKeyToken(series)}"

        fun shouldBypassItemsCache(
            page: Int,
            kw: String,
        ): Boolean {
            val normalizedKw = normalizeCacheToken(kw)
            return page > MAX_CACHEABLE_PAGE || normalizedKw.length > MAX_CACHEABLE_KW_LENGTH
        }

        fun isFirstCursorRequest(cursor: String?): Boolean = cursor.isNullOrBlank()

        fun buildBootstrapCacheKey(
            pageSize: Int,
            sort: PostSearchSortType1,
            tag: String,
        ): String = "size=$pageSize:sort=${sort.name}:tag=${toCacheKeyToken(tag)}"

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
    }
}
