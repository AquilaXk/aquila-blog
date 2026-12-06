package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.post.application.port.input.PostUseCase
import com.back.boundedContexts.post.dto.AdjacentPostsDto
import com.back.boundedContexts.post.dto.CachedPublicPostSeries
import com.back.boundedContexts.post.dto.FeedPostDto
import com.back.boundedContexts.post.dto.PostWithContentDto
import com.back.boundedContexts.post.dto.PublicPostBacklinkItemDto
import com.back.boundedContexts.post.dto.PublicPostBacklinksResBody
import com.back.boundedContexts.post.dto.PublicPostDetailContentCacheDto
import com.back.boundedContexts.post.dto.PublicPostDetailMetaCacheDto
import com.back.boundedContexts.post.dto.PublicPostDetailSnapshotCacheDto
import com.back.boundedContexts.post.dto.PublicSeriesPostItemDto
import com.back.boundedContexts.post.model.PostSummarySource
import com.back.global.app.AppConfig
import com.back.global.exception.application.AppException
import com.back.global.exception.application.ErrorCode
import com.back.global.security.application.ContentHtmlTrustState
import com.back.standard.util.Ut
import io.micrometer.core.instrument.simple.SimpleMeterRegistry
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeAll
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.mockito.Mockito.anyInt
import org.mockito.Mockito.eq
import org.mockito.Mockito.mock
import org.mockito.Mockito.never
import org.mockito.Mockito.verify
import org.mockito.Mockito.`when`
import org.slf4j.LoggerFactory
import org.springframework.cache.Cache
import org.springframework.cache.CacheManager
import org.springframework.cache.concurrent.ConcurrentMapCache
import tools.jackson.module.kotlin.jacksonObjectMapper
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

@DisplayName("PostPublicDetailAndRelationReadSupport 단위 테스트")
class PostPublicDetailAndRelationReadSupportUnitTest {
    private val logger = LoggerFactory.getLogger(PostPublicDetailAndRelationReadSupportUnitTest::class.java)
    private val clock: Clock = Clock.fixed(Instant.parse("2026-12-01T10:00:00Z"), ZoneOffset.UTC)

    private class InterceptingCache(
        private val delegate: Cache,
        private val afterMiss: ConcurrentHashMap<String, () -> Unit>,
    ) : Cache {
        override fun getName(): String = delegate.name

        override fun getNativeCache(): Any = delegate.nativeCache

        override fun get(key: Any): Cache.ValueWrapper? {
            val value = delegate.get(key)
            if (value == null) {
                afterMiss.remove(delegate.name)?.invoke()
            }
            return value
        }

        override fun <T : Any> get(
            key: Any,
            type: Class<T>?,
        ): T? {
            val value = delegate.get(key, type)
            if (value == null) {
                afterMiss.remove(delegate.name)?.invoke()
            }
            return value
        }

        override fun <T : Any> get(
            key: Any,
            valueLoader: Callable<T>,
        ): T? = delegate.get(key, valueLoader)

        override fun put(
            key: Any,
            value: Any?,
        ) = delegate.put(key, value)

        override fun evict(key: Any) = delegate.evict(key)

        override fun clear() = delegate.clear()
    }

    private class Fixture {
        val postUseCase: PostUseCase = mock(PostUseCase::class.java)
        val afterMissHooks = ConcurrentHashMap<String, () -> Unit>()
        private val backingCaches =
            listOf(
                PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT,
                PostQueryCacheNames.DETAIL_PUBLIC_META,
                PostQueryCacheNames.DETAIL_PUBLIC_CONTENT,
                PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE,
                PostQueryCacheNames.SERIES_LIST,
                PostQueryCacheNames.SERIES,
                PostQueryCacheNames.BACKLINKS,
                PostQueryCacheNames.ADJACENT_POSTS,
            ).associateWith { name -> ConcurrentMapCache(name) }
        private val wrappedCaches =
            backingCaches.mapValues { (_, cache) -> InterceptingCache(cache, afterMissHooks) }
        val cacheManager: CacheManager =
            object : CacheManager {
                override fun getCache(name: String): Cache? = wrappedCaches[name]

                override fun getCacheNames(): Collection<String> = wrappedCaches.keys
            }
        val readTxCalls = AtomicInteger(0)

        fun putRaw(
            cacheName: String,
            key: Any,
            value: Any,
        ) {
            backingCaches.getValue(cacheName).put(key, value)
        }

        fun getRaw(
            cacheName: String,
            key: Any,
        ): Any? = backingCaches.getValue(cacheName).get(key)?.get()

        fun buildSupport(
            clock: Clock,
            logger: org.slf4j.Logger,
        ): PostPublicDetailAndRelationReadSupport {
            val cacheSupport =
                PostPublicReadCacheSupport(
                    cacheManager = cacheManager,
                    meterRegistry = SimpleMeterRegistry(),
                    detailContentCacheMaxChars = 16_384,
                    detailSnapshotCacheMaxChars = 16_384,
                    detailCacheLockRegistry = ConcurrentHashMap(),
                    logger = logger,
                )
            val cursorCodec =
                PostPublicCursorCodec(
                    cursorSigningSecret = "0123456789abcdef0123456789abcdef",
                    cursorSigningKeyVersion = "1",
                    cursorPreviousSigningSecret = "",
                    cursorPreviousSigningKeyVersion = "",
                    cursorPreviousExpiresAtEpochSeconds = "",
                    clock = clock,
                )
            val bulkhead =
                PostReadBulkheadService(
                    enabled = false,
                    acquireTimeoutMs = 10L,
                    feedMaxConcurrent = 4,
                    exploreMaxConcurrent = 4,
                    searchMaxConcurrent = 4,
                    detailMaxConcurrent = 4,
                    tagsMaxConcurrent = 4,
                )
            return PostPublicDetailAndRelationReadSupport(
                postUseCase = postUseCase,
                postReadBulkheadService = bulkhead,
                cacheSupport = cacheSupport,
                feedDtoMapper = PostPublicFeedDtoMapper(cursorCodec, null, logger),
                seriesArchiveAssembler = PostPublicSeriesArchiveAssembler(),
                executeReadOnlyTransaction = { action ->
                    readTxCalls.incrementAndGet()
                    action()
                },
            )
        }
    }

    private fun sampleMeta(
        id: Long = 10L,
        listed: Boolean = true,
        seriesName: String? = null,
    ): PublicPostDetailMetaCacheDto =
        PublicPostDetailMetaCacheDto(
            id = id,
            createdAt = Instant.parse("2026-12-01T01:00:00Z"),
            modifiedAt = Instant.parse("2026-12-01T02:00:00Z"),
            authorId = 1L,
            authorName = "작성자",
            authorProfileImageUrl = "/img.png",
            title = "제목 $id",
            version = 1L,
            published = true,
            listed = listed,
            likesCount = 1,
            hitCount = 2,
            summary = "요약",
            summarySource = PostSummarySource.EXTRACTED,
            thumbnail = null,
            scheduledAt = null,
            publishedAt = Instant.parse("2026-12-01T01:00:00Z"),
            seriesName = seriesName,
            seriesOrder = if (seriesName != null) 1 else null,
            canonicalUrl = null,
            tags = listOf("kotlin"),
            category = emptyList(),
            wordCount = 1,
            readingMinutes = 1,
            slug = "post-$id",
        )

    private fun sampleContent(text: String = "본문"): PublicPostDetailContentCacheDto =
        PublicPostDetailContentCacheDto(
            content = text,
            contentHtml = "<p>$text</p>",
            contentHtmlHash = "hash",
            contentHtmlSanitizerPolicyVersion = "v1",
            contentHtmlTrustState = ContentHtmlTrustState.UNKNOWN,
        )

    private fun sampleSnapshot(id: Long = 10L): PublicPostDetailSnapshotCacheDto =
        PublicPostDetailSnapshotCacheDto.from(sampleMeta(id).merge(sampleContent("스냅샷 본문")))

    @Test
    @DisplayName("getPublicPostDetail은 락 전 meta+content 조합 적중 시 DB 조회 없이 병합하고 스냅샷 캐시를 채운다")
    fun `getPublicPostDetail merges preloaded meta and content without db read`() {
        val fixture = Fixture()
        val support = fixture.buildSupport(clock, logger)
        fixture.putRaw(PostQueryCacheNames.DETAIL_PUBLIC_META, 10L, sampleMeta(10L))
        fixture.putRaw(PostQueryCacheNames.DETAIL_PUBLIC_CONTENT, 10L, sampleContent("캐시 본문"))

        val result: PostWithContentDto = support.getPublicPostDetail(10L)

        assertThat(result.id).isEqualTo(10L)
        assertThat(result.content).isEqualTo("캐시 본문")
        assertThat(fixture.readTxCalls.get()).isZero()
        assertThat(fixture.getRaw(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, 10L)).isNotNull()
    }

    @Test
    @DisplayName("getPublicPostDetail은 락 내부 이중 검사에서 음수·스냅샷·meta+content 캐시 적중을 모두 처리한다")
    fun `getPublicPostDetail double checked cache hits inside lock`() {
        // 1. 락 내부 negative cache 적중
        val negFixture = Fixture()
        val negSupport = negFixture.buildSupport(clock, logger)
        negFixture.afterMissHooks[PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE] = {
            negFixture.putRaw(PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE, 11L, true)
        }
        assertThatThrownBy { negSupport.getPublicPostDetail(11L) }
            .isInstanceOf(AppException::class.java)
            .extracting("errorCode")
            .isEqualTo(ErrorCode.NOT_FOUND)
        assertThat(negFixture.readTxCalls.get()).isZero()

        // 2. 락 내부 snapshot cache 적중
        val snapFixture = Fixture()
        val snapSupport = snapFixture.buildSupport(clock, logger)
        snapFixture.afterMissHooks[PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT] = {
            snapFixture.putRaw(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, 12L, sampleSnapshot(12L))
        }
        val fromSnap = snapSupport.getPublicPostDetail(12L)
        assertThat(fromSnap.id).isEqualTo(12L)
        assertThat(fromSnap.content).isEqualTo("스냅샷 본문")
        assertThat(snapFixture.readTxCalls.get()).isZero()

        // 3. 락 내부 meta + content cache 적중
        val metaContentFixture = Fixture()
        val metaContentSupport = metaContentFixture.buildSupport(clock, logger)
        metaContentFixture.afterMissHooks[PostQueryCacheNames.DETAIL_PUBLIC_META] = {
            metaContentFixture.putRaw(PostQueryCacheNames.DETAIL_PUBLIC_META, 13L, sampleMeta(13L))
            metaContentFixture.putRaw(PostQueryCacheNames.DETAIL_PUBLIC_CONTENT, 13L, sampleContent("락내부 본문"))
        }
        val fromLockedMetaContent = metaContentSupport.getPublicPostDetail(13L)
        assertThat(fromLockedMetaContent.id).isEqualTo(13L)
        assertThat(fromLockedMetaContent.content).isEqualTo("락내부 본문")
        assertThat(metaContentFixture.readTxCalls.get()).isZero()
        assertThat(metaContentFixture.getRaw(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, 13L)).isNotNull()
    }

    @Test
    @DisplayName("getPublicPostDetail은 meta 캐시만 있고 DB content가 사라졌으면 stale meta를 제거하고 음수 캐시를 기록한다")
    fun `getPublicPostDetail evicts stale meta and marks negative cache when content missing in db`() {
        val fixture = Fixture()
        val support = fixture.buildSupport(clock, logger)
        fixture.putRaw(PostQueryCacheNames.DETAIL_PUBLIC_META, 14L, sampleMeta(14L))
        `when`(fixture.postUseCase.findPublicDetailContentById(14L)).thenReturn(null)

        assertThatThrownBy { support.getPublicPostDetail(14L) }
            .isInstanceOf(AppException::class.java)
            .extracting("errorCode")
            .isEqualTo(ErrorCode.NOT_FOUND)

        assertThat(fixture.readTxCalls.get()).isEqualTo(1)
        assertThat(fixture.getRaw(PostQueryCacheNames.DETAIL_PUBLIC_META, 14L)).isNull()
        assertThat(fixture.getRaw(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, 14L)).isNull()
        assertThat(fixture.getRaw(PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE, 14L)).isEqualTo(true)
        verify(fixture.postUseCase, never()).findPublicDetailById(14L)
    }

    @Test
    @DisplayName("getPublicBacklinks는 락 내부 이중 검사 적중과 meta 조회 누락 NotFound 경로를 처리한다")
    fun `getPublicBacklinks covers double checked hits and missing meta not found`() {
        // 1. 락 내부 negative cache 적중
        val negFixture = Fixture()
        val negSupport = negFixture.buildSupport(clock, logger)
        negFixture.afterMissHooks[PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE] = {
            negFixture.putRaw(PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE, 21L, true)
        }
        assertThatThrownBy { negSupport.getPublicBacklinks(21L) }
            .isInstanceOf(AppException::class.java)
            .extracting("errorCode")
            .isEqualTo(ErrorCode.NOT_FOUND)
        assertThat(negFixture.readTxCalls.get()).isZero()

        // 2. 락 내부 backlinks cache 적중
        val hitFixture = Fixture()
        val hitSupport = hitFixture.buildSupport(clock, logger)
        val cachedBody =
            PublicPostBacklinksResBody(
                items =
                    listOf(
                        PublicPostBacklinkItemDto(
                            id = 99L,
                            title = "역링크 글",
                            summary = "요약",
                            createdAt = Instant.EPOCH,
                            modifiedAt = Instant.EPOCH,
                        ),
                    ),
            )
        hitFixture.afterMissHooks[PostQueryCacheNames.BACKLINKS] = {
            hitFixture.putRaw(PostQueryCacheNames.BACKLINKS, 22L, cachedBody)
        }
        assertThat(hitSupport.getPublicBacklinks(22L).items).hasSize(1)
        assertThat(hitFixture.readTxCalls.get()).isZero()

        // 3. readable 확인 직후 detail 조회가 null이면 NotFound + 음수 캐시
        val raceFixture = Fixture()
        val raceSupport = raceFixture.buildSupport(clock, logger)
        `when`(raceFixture.postUseCase.isPublicDetailReadable(23L)).thenReturn(true)
        `when`(raceFixture.postUseCase.findPublicDetailById(23L)).thenReturn(null)
        assertThatThrownBy { raceSupport.getPublicBacklinks(23L) }
            .isInstanceOf(AppException::class.java)
            .extracting("errorCode")
            .isEqualTo(ErrorCode.NOT_FOUND)
        assertThat(raceFixture.getRaw(PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE, 23L)).isEqualTo(true)
        assertThat(raceFixture.getRaw(PostQueryCacheNames.BACKLINKS, 23L)).isNull()
        verify(raceFixture.postUseCase, never()).findPublicBacklinkCandidates(eq(23L), anyInt())
    }

    @Test
    @DisplayName("getPostSeries는 락 내부 이중 검사 적중, 미등재/무시리즈 빈 응답, 시리즈 캐시 이중 검사 적중을 처리한다")
    fun `getPostSeries covers double checked hits and empty series for known meta`() {
        // 1. 락 내부 negative cache 적중
        val negFixture = Fixture()
        val negSupport = negFixture.buildSupport(clock, logger)
        negFixture.afterMissHooks[PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE] = {
            negFixture.putRaw(PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE, 31L, true)
        }
        assertThatThrownBy { negSupport.getPostSeries(31L) }
            .isInstanceOf(AppException::class.java)
            .extracting("errorCode")
            .isEqualTo(ErrorCode.NOT_FOUND)
        assertThat(negFixture.readTxCalls.get()).isZero()

        // 2. 락 내부 detail meta 적중 + 시리즈 미지정/공백/미등재 메타 -> 빈 시리즈 응답
        val noSeriesFixture = Fixture()
        val noSeriesSupport = noSeriesFixture.buildSupport(clock, logger)
        noSeriesFixture.afterMissHooks[PostQueryCacheNames.DETAIL_PUBLIC_META] = {
            noSeriesFixture.putRaw(PostQueryCacheNames.DETAIL_PUBLIC_META, 32L, sampleMeta(32L, listed = true, seriesName = null))
        }
        val noSeriesResult = noSeriesSupport.getPostSeries(32L)
        assertThat(noSeriesResult.seriesName).isNull()
        assertThat(noSeriesResult.items).isEmpty()
        assertThat(noSeriesFixture.readTxCalls.get()).isZero()

        val blankSeriesFixture = Fixture()
        val blankSeriesSupport = blankSeriesFixture.buildSupport(clock, logger)
        blankSeriesFixture.putRaw(PostQueryCacheNames.DETAIL_PUBLIC_META, 34L, sampleMeta(34L, listed = true, seriesName = "   "))
        val blankSeriesResult = blankSeriesSupport.getPostSeries(34L)
        assertThat(blankSeriesResult.seriesName).isNull()
        assertThat(blankSeriesResult.items).isEmpty()
        assertThat(blankSeriesFixture.readTxCalls.get()).isZero()

        val unlistedSeriesFixture = Fixture()
        val unlistedSeriesSupport = unlistedSeriesFixture.buildSupport(clock, logger)
        unlistedSeriesFixture.putRaw(PostQueryCacheNames.DETAIL_PUBLIC_META, 35L, sampleMeta(35L, listed = false, seriesName = "Alpha"))
        val unlistedSeriesResult = unlistedSeriesSupport.getPostSeries(35L)
        assertThat(unlistedSeriesResult.seriesName).isNull()
        assertThat(unlistedSeriesResult.items).isEmpty()
        assertThat(unlistedSeriesFixture.readTxCalls.get()).isZero()

        // 3. loadSeriesForKnownMeta 내부 series cache 이중 검사 적중
        val seriesHitFixture = Fixture()
        val seriesHitSupport = seriesHitFixture.buildSupport(clock, logger)
        seriesHitFixture.putRaw(PostQueryCacheNames.DETAIL_PUBLIC_META, 33L, sampleMeta(33L, listed = true, seriesName = "Alpha"))
        val seriesKey = PostPublicReadCacheSupport.buildSeriesCacheKey("Alpha")
        val cachedItems = listOf(PublicSeriesPostItemDto(33L, "제목 33", 1, Instant.EPOCH))
        seriesHitFixture.afterMissHooks[PostQueryCacheNames.SERIES] = {
            seriesHitFixture.putRaw(PostQueryCacheNames.SERIES, seriesKey, CachedPublicPostSeries(cachedItems))
        }
        val seriesHitResult = seriesHitSupport.getPostSeries(33L)
        assertThat(seriesHitResult.seriesName).isEqualTo("Alpha")
        assertThat(seriesHitResult.items).hasSize(1)
        assertThat(seriesHitFixture.readTxCalls.get()).isZero()
    }

    @Test
    @DisplayName("getPublicSeriesArchive는 DB 행이 비어 있으면 태그 조회 없이 빈 아카이브를 반환하고 캐시한다")
    fun `getPublicSeriesArchive returns empty archive when db has no series rows`() {
        val fixture = Fixture()
        val support = fixture.buildSupport(clock, logger)
        `when`(fixture.postUseCase.findPublicSeriesArchiveRows()).thenReturn(emptyList())

        val result = support.getPublicSeriesArchive()

        assertThat(result.totalSeriesCount).isZero()
        assertThat(result.totalPostCount).isZero()
        assertThat(result.series).isEmpty()
        verify(fixture.postUseCase, never()).findPublicSeriesPostTags()
        assertThat(fixture.getRaw(PostQueryCacheNames.SERIES_LIST, "public")).isNotNull()
    }

    @Test
    @DisplayName("getAdjacentPosts는 락 내부 음수 캐시 및 인접 글 캐시 이중 검사 적중을 처리한다")
    fun `getAdjacentPosts covers double checked negative and adjacent cache hits`() {
        // 1. 락 내부 negative cache 적중
        val negFixture = Fixture()
        val negSupport = negFixture.buildSupport(clock, logger)
        negFixture.afterMissHooks[PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE] = {
            negFixture.putRaw(PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE, 41L, true)
        }
        assertThatThrownBy { negSupport.getAdjacentPosts(41L) }
            .isInstanceOf(AppException::class.java)
            .extracting("errorCode")
            .isEqualTo(ErrorCode.NOT_FOUND)
        assertThat(negFixture.readTxCalls.get()).isZero()

        // 2. 락 내부 adjacent cache 적중
        val hitFixture = Fixture()
        val hitSupport = hitFixture.buildSupport(clock, logger)
        val cachedAdjacent =
            AdjacentPostsDto(
                previousPost =
                    FeedPostDto(
                        id = 41L,
                        createdAt = Instant.parse("2026-12-01T00:00:00Z"),
                        modifiedAt = Instant.parse("2026-12-01T00:00:00Z"),
                        publishedAt = Instant.parse("2026-12-01T00:00:00Z"),
                        authorId = 1L,
                        authorName = "작성자",
                        authorProfileImgUrl = "/img.png",
                        title = "이전 글",
                        summary = "이전 요약",
                        summarySource = PostSummarySource.EXTRACTED,
                        tags = listOf("kotlin"),
                        category = emptyList(),
                        published = true,
                        listed = true,
                        likesCount = 1,
                        hitCount = 2,
                        slug = "prev-41",
                    ),
                nextPost =
                    FeedPostDto(
                        id = 43L,
                        createdAt = Instant.parse("2026-12-01T02:00:00Z"),
                        modifiedAt = Instant.parse("2026-12-01T02:00:00Z"),
                        publishedAt = Instant.parse("2026-12-01T02:00:00Z"),
                        authorId = 1L,
                        authorName = "작성자",
                        authorProfileImgUrl = "/img.png",
                        title = "다음 글",
                        summary = "다음 요약",
                        summarySource = PostSummarySource.EXTRACTED,
                        tags = listOf("kotlin"),
                        category = emptyList(),
                        published = true,
                        listed = true,
                        likesCount = 0,
                        hitCount = 1,
                        slug = "next-43",
                    ),
            )
        hitFixture.afterMissHooks[PostQueryCacheNames.ADJACENT_POSTS] = {
            hitFixture.putRaw(PostQueryCacheNames.ADJACENT_POSTS, 42L, cachedAdjacent)
        }
        val result = hitSupport.getAdjacentPosts(42L)
        assertThat(result).isEqualTo(cachedAdjacent)
        assertThat(hitFixture.readTxCalls.get()).isZero()
    }

    companion object {
        @JvmStatic
        @BeforeAll
        fun initObjectMapper() {
            Ut.JSON.objectMapper = jacksonObjectMapper()
            AppConfig(
                siteBackUrl = "http://localhost:8080",
                siteFrontUrl = "http://localhost:3000",
            )
        }
    }
}
