package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.member.domain.shared.memberMixin.MemberProfileWorkspaceContent
import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.dto.AdjacentPostsDto
import com.back.boundedContexts.post.dto.CachedPublicPostSeries
import com.back.boundedContexts.post.dto.FeedPostDto
import com.back.boundedContexts.post.dto.PostWithContentDto
import com.back.boundedContexts.post.dto.PublicPostBacklinkItemDto
import com.back.boundedContexts.post.dto.PublicPostBacklinksResBody
import com.back.boundedContexts.post.dto.PublicPostDetailContentCacheDto
import com.back.boundedContexts.post.dto.PublicPostDetailMetaCacheDto
import com.back.boundedContexts.post.dto.PublicSearchFacetsResBody
import com.back.boundedContexts.post.dto.PublicSeriesArchiveRowProjection
import com.back.boundedContexts.post.dto.PublicSeriesPostItemDto
import com.back.boundedContexts.post.dto.PublicSitemapPostItemDto
import com.back.boundedContexts.post.dto.PublicSitemapPostsResBody
import com.back.boundedContexts.post.dto.TagCountDto
import com.back.boundedContexts.post.model.PostSummarySource
import com.back.global.app.AppConfig
import com.back.global.exception.application.AppException
import com.back.global.exception.application.ErrorCode
import com.back.global.security.application.ContentHtmlTrustState
import com.back.standard.dto.page.PagedResult
import com.back.standard.dto.post.type1.PostSearchSortType1
import com.back.standard.util.Ut
import io.micrometer.core.instrument.simple.SimpleMeterRegistry
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeAll
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.mockito.Mockito
import org.mockito.Mockito.doThrow
import org.mockito.Mockito.mock
import org.mockito.Mockito.`when`
import org.slf4j.LoggerFactory
import org.springframework.cache.Cache
import org.springframework.cache.CacheManager
import org.springframework.cache.concurrent.ConcurrentMapCacheManager
import tools.jackson.module.kotlin.jacksonObjectMapper
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

@DisplayName("PostPublicReadQueryService 분해 협력자 단위 테스트")
class PostPublicReadCollaboratorsUnitTest {
    private val logger = LoggerFactory.getLogger(PostPublicReadCollaboratorsUnitTest::class.java)
    private val clock: Clock = Clock.fixed(Instant.parse("2026-12-01T10:00:00Z"), ZoneOffset.UTC)
    private val cursorCodec =
        PostPublicCursorCodec(
            cursorSigningSecret = "0123456789abcdef0123456789abcdef",
            cursorSigningKeyVersion = "1",
            cursorPreviousSigningSecret = "",
            cursorPreviousSigningKeyVersion = "",
            cursorPreviousExpiresAtEpochSeconds = "",
            clock = clock,
        )

    private fun testMember(id: Long = 1L): Member =
        Member(
            id = id,
            username = "reader$id",
            nickname = "작성자$id",
            apiKey = "key-$id",
        ).apply {
            createdAt = Instant.parse("2026-12-01T00:00:00Z")
            modifiedAt = Instant.parse("2026-12-01T00:00:00Z")
            setProfileWorkspacePublishedContent(MemberProfileWorkspaceContent())
        }

    private fun testPost(
        id: Long = 10L,
        author: Member = testMember(),
        initializedDates: Boolean = true,
    ): Post =
        Post(
            id = id,
            author = author,
            title = "제목 $id",
            content = "tags: kotlin\n\n본문 $id",
            published = true,
            listed = true,
        ).apply {
            if (initializedDates) {
                createdAt = Instant.parse("2026-12-01T01:00:00Z").plusSeconds(id)
                modifiedAt = Instant.parse("2026-12-01T02:00:00Z").plusSeconds(id)
            }
        }

    private fun samplePostWithContent(
        id: Long = 10L,
        content: String = "본문",
        contentHtml: String? = null,
    ): PostWithContentDto =
        PostWithContentDto(
            id = id,
            createdAt = Instant.parse("2026-12-01T01:00:00Z"),
            modifiedAt = Instant.parse("2026-12-01T02:00:00Z"),
            authorId = 1L,
            authorName = "작성자",
            authorUsername = "작성자",
            authorProfileImageUrl = "/img.png",
            authorProfileImageDirectUrl = "/img.png",
            title = "제목 $id",
            content = content,
            contentHtml = contentHtml,
            version = 1L,
            published = true,
            listed = true,
            likesCount = 1,
            hitCount = 2,
            summary = "요약",
            summarySource = PostSummarySource.EXTRACTED,
            contentHtmlHash = null,
            contentHtmlSanitizerPolicyVersion = null,
            contentHtmlTrustState = ContentHtmlTrustState.UNKNOWN,
            thumbnail = null,
            scheduledAt = null,
            publishedAt = Instant.parse("2026-12-01T01:00:00Z"),
            seriesName = null,
            seriesOrder = null,
            canonicalUrl = null,
            tags = listOf("kotlin"),
            category = emptyList(),
            wordCount = 1,
            readingMinutes = 1,
        )

    private fun sampleFeedDto(id: Long): FeedPostDto =
        FeedPostDto(
            id = id,
            createdAt = Instant.parse("2026-12-01T01:00:00Z"),
            modifiedAt = Instant.parse("2026-12-01T02:00:00Z"),
            authorId = 1L,
            authorName = "작성자",
            authorUsername = "작성자",
            authorProfileImgUrl = "/img.png",
            title = "제목 $id",
            thumbnail = null,
            summary = "요약 $id",
            summarySource = PostSummarySource.EXTRACTED,
            tags = emptyList(),
            category = emptyList(),
            published = true,
            listed = true,
            likesCount = 0,
            hitCount = 0,
        )

    @Test
    @DisplayName("PostPublicFeedDtoMapper는 페이지·커서·스니펫·매핑 실패 메트릭 전 분기를 검증한다")
    fun feedDtoMapperCoversAllPaths() {
        val meterRegistry = SimpleMeterRegistry()
        val mapper = PostPublicFeedDtoMapper(cursorCodec, meterRegistry, logger)
        val noMetricsMapper = PostPublicFeedDtoMapper(cursorCodec, null, logger)

        val validPost1 = testPost(1L)
        val validPost2 = testPost(2L)
        val brokenPost = testPost(3L, initializedDates = false)

        val paged =
            mapper.toFeedPostDtoPage(
                PagedResult(content = listOf(validPost1, validPost2, brokenPost), page = 1, pageSize = 10, totalElements = 3),
                mapOf(1L to "<em>snippet</em>", 2L to ""),
            )
        assertThat(paged.content).hasSize(2)
        assertThat(paged.content[0].highlightSnippet).isEqualTo("<em>snippet</em>")
        assertThat(paged.content[1].highlightSnippet).isNull()

        assertThat(mapper.toCursorFeedPageDto(emptyList(), 5, PostSearchSortType1.CREATED_AT).content).isEmpty()
        assertThat(noMetricsMapper.toCursorFeedPageDto(listOf(brokenPost), 5, PostSearchSortType1.CREATED_AT).content).isEmpty()

        val cursorNoNext = mapper.toCursorFeedPageDto(listOf(validPost1), 5, PostSearchSortType1.CREATED_AT)
        assertThat(cursorNoNext.hasNext).isFalse()
        assertThat(cursorNoNext.nextCursor).isNull()

        val cursorHasNext = mapper.toCursorFeedPageDto(listOf(validPost1, validPost2), 1, PostSearchSortType1.CREATED_AT)
        assertThat(cursorHasNext.hasNext).isTrue()
        assertThat(cursorHasNext.nextCursor).isNotBlank()

        val clampedZeroPageSize = mapper.toCursorFeedPageDto(listOf(validPost1, validPost2), 0, PostSearchSortType1.CREATED_AT)
        assertThat(clampedZeroPageSize.pageSize).isEqualTo(1)
        assertThat(clampedZeroPageSize.content).hasSize(1)
        assertThat(clampedZeroPageSize.hasNext).isTrue()
        assertThat(clampedZeroPageSize.nextCursor).isNotBlank()

        val clampedNegativePageSize = mapper.toCursorFeedPageDto(listOf(validPost1), -3, PostSearchSortType1.CREATED_AT)
        assertThat(clampedNegativePageSize.pageSize).isEqualTo(1)
        assertThat(clampedNegativePageSize.content).hasSize(1)
        assertThat(clampedNegativePageSize.hasNext).isFalse()
        assertThat(clampedNegativePageSize.nextCursor).isNull()
        assertThat(meterRegistry.counter("post.feed.dto.mapping.failure", "failureType", "core").count()).isEqualTo(1.0)
    }

    @Test
    @DisplayName("PostPublicSeriesArchiveAssembler는 시리즈 그룹화·정렬·대표 태그 빈도 상한 전 분기를 검증한다")
    fun seriesArchiveAssemblerCoversAllPaths() {
        val assembler = PostPublicSeriesArchiveAssembler()
        assertThat(assembler.assemble(emptyList(), emptyMap()).totalPostCount).isZero()

        val t0 = Instant.parse("2026-12-01T00:00:00Z")
        val t1 = t0.plusSeconds(100)
        val t2 = t0.plusSeconds(200)
        val rows =
            listOf(
                PublicSeriesArchiveRowProjection(1L, "   ", null, "공백시리즈", "", t0, t0, null),
                PublicSeriesArchiveRowProjection(2L, "Alpha", 2, "두번째", "요약", t0, t2, t2),
                PublicSeriesArchiveRowProjection(3L, "Alpha", 1, "첫번째", "요약", t0, t0, null),
                PublicSeriesArchiveRowProjection(4L, "Beta", null, "베타", "", t0, t1, t1),
                PublicSeriesArchiveRowProjection(5L, "beta", null, "소문자베타", "", t0, t1, t1),
            )
        val alphaTags = listOf("pinned", "  ", "kotlin", "KOTLIN") + (1..13).map { "tag-${'m' - it % 10}-$it" }
        val tagsByPostId =
            mapOf(
                2L to listOf("Kotlin", "spring"),
                3L to alphaTags + listOf("kotlin", "Zeta", "zeta", "alpha"),
                4L to listOf("backend"),
                5L to listOf("backend"),
            )

        val result = assembler.assemble(rows, tagsByPostId)
        assertThat(result.totalSeriesCount).isEqualTo(3)
        assertThat(result.series[0].seriesName).isEqualTo("Alpha")
        assertThat(result.series[0].tags).hasSize(12)
        assertThat(result.series[0].tags).doesNotContain("pinned")
        assertThat(result.series[0].items.map { it.id }).containsExactly(3L, 2L)
        assertThat(result.series.map { it.seriesName }).containsExactly("Alpha", "Beta", "beta")
    }

    @Test
    @DisplayName("PostPublicReadCacheSupport는 캐시 직렬화·음수 센티널·단일 비행 락·메트릭 전 분기를 검증한다")
    fun cacheSupportCoversAllCacheAndFailurePaths() {
        val cacheManager =
            ConcurrentMapCacheManager(
                PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT,
                PostQueryCacheNames.DETAIL_PUBLIC_META,
                PostQueryCacheNames.DETAIL_PUBLIC_CONTENT,
                PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE,
                PostQueryCacheNames.TAGS,
                PostQueryCacheNames.SEARCH_FACETS,
                PostQueryCacheNames.SEARCH_NEGATIVE,
                PostQueryCacheNames.SITEMAP,
                PostQueryCacheNames.SERIES_LIST,
                PostQueryCacheNames.SERIES,
                PostQueryCacheNames.BACKLINKS,
                PostQueryCacheNames.ADJACENT_POSTS,
            )
        val meterRegistry = SimpleMeterRegistry()
        val lockRegistry = ConcurrentHashMap<Long, PostPublicReadCacheSupport.DetailCacheLock>()
        val support =
            PostPublicReadCacheSupport(
                cacheManager = cacheManager,
                meterRegistry = meterRegistry,
                detailContentCacheMaxChars = 2_048,
                detailSnapshotCacheMaxChars = 4_096,
                detailCacheLockRegistry = lockRegistry,
                logger = logger,
            )

        // withDetailCacheLock 경합 시 waiters > 0 및 <= 0 분기 모두 검증
        val firstEntered = CountDownLatch(1)
        val releaseFirst = CountDownLatch(1)
        val secondQueued = CountDownLatch(1)
        val executor = Executors.newFixedThreadPool(2)
        try {
            val f1 =
                executor.submit<String> {
                    support.withDetailCacheLock(77L) {
                        firstEntered.countDown()
                        assertThat(releaseFirst.await(5, TimeUnit.SECONDS)).isTrue()
                        "first"
                    }
                }
            assertThat(firstEntered.await(5, TimeUnit.SECONDS)).isTrue()
            val f2 =
                executor.submit<String> {
                    secondQueued.countDown()
                    support.withDetailCacheLock(77L) {
                        "second"
                    }
                }
            assertThat(secondQueued.await(5, TimeUnit.SECONDS)).isTrue()
            val waitStart = System.nanoTime()
            while ((lockRegistry[77L]?.waiters ?: 0) < 2 && System.nanoTime() - waitStart < 2_000_000_000L) {
                Thread.yield()
            }
            releaseFirst.countDown()
            assertThat(f1.get(5, TimeUnit.SECONDS)).isEqualTo("first")
            assertThat(f2.get(5, TimeUnit.SECONDS)).isEqualTo("second")
            assertThat(lockRegistry).doesNotContainKey(77L)
        } finally {
            executor.shutdownNow()
        }

        // Snapshot hit / miss / skip_large
        assertThat(support.readCachedPublicPostDetailSnapshot(10L)).isNull()
        val smallDetail = samplePostWithContent(10L, "짧은 본문", "<p>짧은</p>")
        support.cachePublicPostDetailSnapshot(10L, smallDetail)
        assertThat(support.readCachedPublicPostDetailSnapshot(10L)?.title).isEqualTo("제목 10")
        val largeDetail = samplePostWithContent(11L, "x".repeat(5_000), null)
        support.cachePublicPostDetailSnapshot(11L, largeDetail)
        assertThat(support.readCachedPublicPostDetailSnapshot(11L)).isNull()

        // Detail meta & content
        assertThatThrownBy { support.getOrLoadPublicPostDetailMeta(404L) { null } }
            .isInstanceOf(AppException::class.java)
            .extracting("errorCode")
            .isEqualTo(ErrorCode.NOT_FOUND)
        assertThat(support.isDetailNegativeCached(404L)).isTrue()

        val loadedPost = testPost(12L)
        val (meta, returnedPost) = support.getOrLoadPublicPostDetailMeta(12L) { loadedPost }
        assertThat(meta.id).isEqualTo(12L)
        assertThat(returnedPost).isSameAs(loadedPost)
        val (cachedMeta, cachedPost) = support.getOrLoadPublicPostDetailMeta(12L) { null }
        assertThat(cachedMeta.id).isEqualTo(12L)
        assertThat(cachedPost).isNull()

        val loadedContentFromPost = support.getOrLoadPublicPostDetailContent(12L, loadedPost) { null }
        assertThat(loadedContentFromPost.content).contains("본문 12")
        assertThat(support.getOrLoadPublicPostDetailContent(12L, null) { null }.content).contains("본문 12")

        val largePost = testPost(13L).apply { modify("제목", "y".repeat(3_000), true, true) }
        val largeLoaded = support.getOrLoadPublicPostDetailContent(13L, largePost) { null }
        assertThat(largeLoaded.content).hasSize(3_000)

        val fromLoader =
            support.getOrLoadPublicPostDetailContent(14L, null) {
                PublicPostDetailContentCacheDto("본문 14", null, null, null, ContentHtmlTrustState.UNKNOWN)
            }
        assertThat(fromLoader.content).isEqualTo("본문 14")

        cacheManager.getCache(PostQueryCacheNames.DETAIL_PUBLIC_META)!!.put(15L, PublicPostDetailMetaCacheDto(id = 15L))
        assertThatThrownBy { support.getOrLoadPublicPostDetailContent(15L, null) { null } }
            .isInstanceOf(AppException::class.java)
        assertThat(support.isDetailNegativeCached(15L)).isTrue()

        // Tags cache: miss -> put -> hit -> mismatch types
        val loadedTags = support.resolveCachedPublicTagCounts { listOf(TagCountDto("kotlin", 3)) }
        assertThat(loadedTags).hasSize(1)
        assertThat(support.resolveCachedPublicTagCounts { emptyList() }).hasSize(1)
        val tagsCache = cacheManager.getCache(PostQueryCacheNames.TAGS)!!
        tagsCache.put("public", "not-a-list")
        assertThat(support.resolveCachedPublicTagCounts { listOf(TagCountDto("spring", 2)) }).hasSize(1)
        tagsCache.put("public", listOf("bad-element"))
        assertThat(support.resolveCachedPublicTagCounts { listOf(TagCountDto("java", 1)) }).hasSize(1)

        // Other caches (with null & non-null payloadBytes + AdjacentPosts null/non-null)
        assertThat(support.readCachedSearchFacets("k1")).isNull()
        support.cacheSearchFacets("k1", PublicSearchFacetsResBody(totalPosts = 2L))
        assertThat(support.readCachedSearchFacets("k1")?.totalPosts).isEqualTo(2L)

        assertThat(support.readCachedSitemap("all")).isNull()
        support.cacheSitemap("all", PublicSitemapPostsResBody(listOf(PublicSitemapPostItemDto(1L, Instant.EPOCH, Instant.EPOCH)), false))
        assertThat(support.readCachedSitemap("all")?.items).hasSize(1)

        assertThat(support.readCachedSeriesArchive()).isNull()
        support.cacheSeriesArchive(
            com.back.boundedContexts.post.dto
                .PublicSeriesArchiveListResBody(totalPostCount = 5),
        )
        assertThat(support.readCachedSeriesArchive()?.totalPostCount).isEqualTo(5)

        assertThat(support.readCachedSeriesPosts("Alpha")).isNull()
        support.cacheSeriesPosts("Alpha", CachedPublicPostSeries(listOf(PublicSeriesPostItemDto(1L, "글", 1, Instant.EPOCH))))
        assertThat(support.readCachedSeriesPosts("Alpha")?.items).hasSize(1)

        assertThat(support.readCachedBacklinks(10L)).isNull()
        support.cacheBacklinks(
            10L,
            PublicPostBacklinksResBody(
                listOf(PublicPostBacklinkItemDto(2L, "역링크", "요약", Instant.EPOCH, Instant.EPOCH)),
            ),
        )
        assertThat(support.readCachedBacklinks(10L)?.items).hasSize(1)

        assertThat(support.readCachedAdjacentPosts(10L)).isNull()
        support.cacheAdjacentPosts(10L, AdjacentPostsDto(null, null))
        support.cacheAdjacentPosts(10L, AdjacentPostsDto(sampleFeedDto(9L), sampleFeedDto(11L)))
        assertThat(support.readCachedAdjacentPosts(10L)?.previousPost?.id).isEqualTo(9L)

        // Search negative cache & sentinels
        assertThat(support.isSearchNegativeCached(2, 10, PostSearchSortType1.CREATED_AT, "kw", "", "")).isFalse()
        assertThat(support.isSearchNegativeCached(1, 10, PostSearchSortType1.CREATED_AT, "kw", "", "")).isFalse()
        support.recordSearchNegativeResult(1, 10, PostSearchSortType1.CREATED_AT, "kw", "", "", isResultEmpty = true)
        assertThat(support.isSearchNegativeCached(1, 10, PostSearchSortType1.CREATED_AT, "kw", "", "")).isTrue()
        support.recordSearchNegativeResult(1, 10, PostSearchSortType1.CREATED_AT, "kw", "", "", isResultEmpty = false)
        assertThat(support.isSearchNegativeCached(1, 10, PostSearchSortType1.CREATED_AT, "kw", "", "")).isFalse()
        support.recordSearchNegativeResult(2, 10, PostSearchSortType1.CREATED_AT, "kw", "", "", isResultEmpty = true)

        val negCache = cacheManager.getCache(PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE)!!
        listOf("true", "1", "yes", "y", "on", 1, true).forEach { value ->
            negCache.put(500L, value)
            assertThat(support.isDetailNegativeCached(500L)).isTrue()
        }
        listOf("false", "0", "no", "n", "off", "unknown", 0, false, Any()).forEach { value ->
            negCache.put(501L, value)
            assertThat(support.isDetailNegativeCached(501L)).isFalse()
        }
    }

    @Test
    @DisplayName("PostPublicReadCacheSupport는 null Cache/CacheManager 및 읽기/쓰기 예외 복구를 안전하게 처리한다")
    fun cacheSupportHandlesNullCachesAndFailures() {
        val nullCacheManager = mock(CacheManager::class.java)
        val nullSupport =
            PostPublicReadCacheSupport(
                cacheManager = nullCacheManager,
                meterRegistry = null,
                detailContentCacheMaxChars = 100,
                detailSnapshotCacheMaxChars = 200,
                detailCacheLockRegistry = ConcurrentHashMap(),
                logger = logger,
            )

        assertThat(nullSupport.readCachedDetailMeta(1L)).isNull()
        assertThat(nullSupport.readCachedDetailContent(1L)).isNull()
        assertThat(nullSupport.isDetailNegativeCached(1L)).isFalse()
        nullSupport.markDetailNegativeCache(1L)
        nullSupport.cacheSearchFacets("k", PublicSearchFacetsResBody())
        nullSupport.recordSearchNegativeResult(1, 10, PostSearchSortType1.CREATED_AT, "kw", "", "", true)
        nullSupport.recordSearchNegativeResult(1, 10, PostSearchSortType1.CREATED_AT, "kw", "", "", false)
        assertThat(nullSupport.resolveCachedPublicTagCounts { listOf(TagCountDto("kotlin", 1)) }).hasSize(1)

        val failingManager = mock(CacheManager::class.java)
        val failingCache = mock(Cache::class.java)
        val failingSupport =
            PostPublicReadCacheSupport(
                cacheManager = failingManager,
                meterRegistry = SimpleMeterRegistry(),
                detailContentCacheMaxChars = 2_048,
                detailSnapshotCacheMaxChars = 4_096,
                detailCacheLockRegistry = ConcurrentHashMap(),
                logger = logger,
            )
        `when`(failingManager.getCache(PostQueryCacheNames.TAGS)).thenThrow(RuntimeException("no cache"))
        assertThat(failingSupport.resolveCachedPublicTagCounts { listOf(TagCountDto("t", 1)) }).hasSize(1)

        Mockito.reset(failingManager)
        `when`(failingManager.getCache(Mockito.anyString())).thenReturn(failingCache)
        `when`(failingCache.get("public")).thenThrow(RuntimeException("read fail"))
        doThrow(RuntimeException("put fail")).`when`(failingCache).put(Mockito.any(), Mockito.any())
        doThrow(RuntimeException("evict fail")).`when`(failingCache).evict(Mockito.any())
        assertThat(failingSupport.resolveCachedPublicTagCounts { listOf(TagCountDto("t", 1)) }).hasSize(1)

        `when`(failingCache.get(1L, PublicPostDetailMetaCacheDto::class.java)).thenThrow(RuntimeException("bad meta"))
        assertThat(failingSupport.readCachedDetailMeta(1L)).isNull()

        `when`(failingCache.get(1L)).thenThrow(RuntimeException("bad neg"))
        assertThat(failingSupport.isDetailNegativeCached(1L)).isFalse()
        failingSupport.markDetailNegativeCache(1L)
        failingSupport.cachePublicPostDetailSnapshot(1L, samplePostWithContent(1L, "본문\r\n\t", null))
        assertThatThrownBy { failingSupport.getOrLoadPublicPostDetailContent(1L, null) { null } }
            .isInstanceOf(AppException::class.java)
        failingSupport.recordSearchNegativeResult(1, 10, PostSearchSortType1.CREATED_AT, "kw", "", "", true)
        failingSupport.recordSearchNegativeResult(1, 10, PostSearchSortType1.CREATED_AT, "kw", "", "", false)

        // key with control characters in log sanitization on exception
        val dirtyKey = "bad\r\n\tkey-${"a".repeat(150)}"
        `when`(failingCache.get(dirtyKey, PublicSearchFacetsResBody::class.java)).thenThrow(RuntimeException("read fail"))
        assertThat(failingSupport.readCachedSearchFacets(dirtyKey)).isNull()
    }

    @Test
    @DisplayName("PostPublicReadCacheSupport Companion 정적 캐시 키/바이패스 헬퍼가 경계 입력을 일관되게 판별한다")
    fun cacheSupportCompanionHelpersCoverBoundaries() {
        assertThat(PostPublicReadCacheSupport.normalizeCacheToken("  Hello   World  ")).isEqualTo("hello world")
        assertThat(PostPublicReadQueryService.normalizeCacheToken("  Hello   World  ")).isEqualTo("hello world")
        assertThat(PostPublicReadCacheSupport.toCacheKeyToken("   ")).isEqualTo("_")
        assertThat(PostPublicReadCacheSupport.toCacheKeyToken("kotlin")).isEqualTo("kotlin")
        assertThat(PostPublicReadCacheSupport.toCacheKeyToken("a".repeat(25))).startsWith("__h:")

        assertThat(PostPublicReadCacheSupport.shouldBypassExploreCache(11, "", "")).isTrue()
        assertThat(PostPublicReadCacheSupport.shouldBypassExploreCache(1, "k".repeat(25), "")).isTrue()
        assertThat(PostPublicReadCacheSupport.shouldBypassExploreCache(1, "", "t".repeat(25))).isTrue()
        assertThat(PostPublicReadCacheSupport.shouldBypassExploreCache(1, "a".repeat(17), "b".repeat(17))).isTrue()
        assertThat(PostPublicReadCacheSupport.shouldBypassExploreCache(1, "kotlin", "spring")).isFalse()

        assertThat(PostPublicReadCacheSupport.shouldBypassSearchCache(1, "", "", "")).isTrue()
        assertThat(PostPublicReadCacheSupport.shouldBypassSearchCache(11, "kw", "", "")).isTrue()
        assertThat(PostPublicReadCacheSupport.shouldBypassSearchCache(1, "k".repeat(25), "", "")).isTrue()
        assertThat(PostPublicReadCacheSupport.shouldBypassSearchCache(1, "", "t".repeat(25), "")).isTrue()
        assertThat(PostPublicReadCacheSupport.shouldBypassSearchCache(1, "", "", "s".repeat(25))).isTrue()
        assertThat(PostPublicReadCacheSupport.shouldBypassSearchCache(1, "a".repeat(15), "b".repeat(15), "c".repeat(5))).isTrue()
        assertThat(PostPublicReadCacheSupport.shouldBypassSearchCache(1, "kw", "tag", "ser")).isFalse()

        assertThat(PostPublicReadCacheSupport.shouldBypassSearchFacetsCache("k".repeat(25), "", "")).isTrue()
        assertThat(PostPublicReadCacheSupport.shouldBypassSearchFacetsCache("", "t".repeat(25), "")).isTrue()
        assertThat(PostPublicReadCacheSupport.shouldBypassSearchFacetsCache("", "", "s".repeat(25))).isTrue()
        assertThat(PostPublicReadCacheSupport.shouldBypassSearchFacetsCache("a".repeat(15), "b".repeat(15), "c".repeat(5))).isTrue()
        assertThat(PostPublicReadCacheSupport.shouldBypassSearchFacetsCache("kw", "tag", "ser")).isFalse()

        val keyBase = PostPublicReadCacheSupport.buildSearchCacheKeyStatic(1, 10, PostSearchSortType1.CREATED_AT, "kw", "", "")
        val keyFaceted = PostPublicReadCacheSupport.buildSearchCacheKeyStatic(1, 10, PostSearchSortType1.CREATED_AT, "kw", "tag", "ser")
        assertThat(keyBase).doesNotContain(":tag=")
        assertThat(keyFaceted).contains(":tag=tag:series=ser")
        assertThat(PostPublicReadCacheSupport.buildSearchFacetsCacheKey("kw", "tag", "ser"))
            .isEqualTo("facets:kw=kw:tag=tag:series=ser")

        assertThat(PostPublicReadCacheSupport.shouldBypassItemsCache(11, "")).isTrue()
        assertThat(PostPublicReadCacheSupport.shouldBypassItemsCache(1, "a".repeat(25))).isTrue()
        assertThat(PostPublicReadCacheSupport.shouldBypassItemsCache(1, "ok")).isFalse()
        assertThat(PostPublicReadCacheSupport.isFirstCursorRequest(null)).isTrue()
        assertThat(PostPublicReadCacheSupport.isFirstCursorRequest("  ")).isTrue()
        assertThat(PostPublicReadCacheSupport.isFirstCursorRequest("abc")).isFalse()
        assertThat(PostPublicReadCacheSupport.buildBootstrapCacheKey(20, PostSearchSortType1.CREATED_AT, "spring"))
            .isEqualTo("size=20:sort=CREATED_AT:tag=spring")
        assertThat(PostPublicReadCacheSupport.buildSeriesCacheKey(" 시리즈 ")).startsWith("series:")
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
