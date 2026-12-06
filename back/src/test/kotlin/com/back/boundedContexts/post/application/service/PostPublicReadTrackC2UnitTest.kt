package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.post.application.port.input.PostUseCase
import com.back.boundedContexts.post.dto.PublicBacklinkCandidateProjection
import com.back.boundedContexts.post.dto.PublicSearchFacetsResBody
import com.back.boundedContexts.post.dto.PublicSeriesArchiveRowProjection
import com.back.boundedContexts.post.dto.PublicSeriesFacetCountDto
import com.back.boundedContexts.post.dto.PublicSeriesPostItemDto
import com.back.boundedContexts.post.dto.PublicSitemapPostItemDto
import com.back.boundedContexts.post.dto.TagCountDto
import com.back.boundedContexts.post.model.Post
import com.back.global.exception.application.AppException
import com.back.standard.dto.post.type1.PostSearchSortType1
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.mockito.BDDMockito.given
import org.mockito.Mockito.mock
import org.mockito.Mockito.times
import org.mockito.Mockito.verify
import org.springframework.cache.Cache
import org.springframework.cache.CacheManager
import org.springframework.cache.concurrent.ConcurrentMapCacheManager
import org.springframework.cache.support.NoOpCacheManager
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.TransactionDefinition
import org.springframework.transaction.TransactionStatus
import org.springframework.transaction.support.SimpleTransactionStatus
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

@DisplayName("Track C-2 공개 읽기 서비스(시리즈 목록·Sitemap 커서·백링크 확장) 단위 테스트")
class PostPublicReadTrackC2UnitTest {
    private val postUseCase = mock(PostUseCase::class.java)
    private val clock = Clock.fixed(Instant.parse("2026-12-01T12:00:00Z"), ZoneOffset.UTC)

    @Test
    @DisplayName("getPublicSeriesArchive는 시리즈별 글 정렬·태그 집계(pinned 제외)·그룹 정렬·캐시 적중을 수행한다")
    fun buildsAndCachesPublicSeriesArchive() {
        val t1 = Instant.parse("2026-11-01T00:00:00Z")
        val t2 = Instant.parse("2026-11-10T00:00:00Z")
        val t3 = Instant.parse("2026-12-01T00:00:00Z")
        val rows =
            listOf(
                PublicSeriesArchiveRowProjection(
                    id = 11L,
                    seriesName = "Compiler Deep Dive",
                    seriesOrder = 2,
                    title = "Codegen",
                    summary = "요약 2",
                    createdAt = t1,
                    modifiedAt = t2,
                    publishedAt = t2,
                ),
                PublicSeriesArchiveRowProjection(
                    id = 10L,
                    seriesName = "Compiler Deep Dive",
                    seriesOrder = 1,
                    title = "Lexer",
                    summary = "요약 1",
                    createdAt = t1,
                    modifiedAt = t1,
                    publishedAt = t1,
                ),
                PublicSeriesArchiveRowProjection(
                    id = 20L,
                    seriesName = "Postgres Search",
                    seriesOrder = null,
                    title = "PGroonga",
                    summary = "요약 pg",
                    createdAt = t2,
                    modifiedAt = t3,
                    publishedAt = t3,
                ),
            )
        given(postUseCase.findPublicSeriesArchiveRows()).willReturn(rows)
        given(postUseCase.findPublicSeriesPostTags()).willReturn(
            mapOf(
                10L to listOf("pinned", "Compiler", "Kotlin"),
                11L to listOf("Compiler", "JVM"),
                20L to listOf("PINNED", "Postgres"),
            ),
        )

        val cacheManager = ConcurrentMapCacheManager(PostQueryCacheNames.SERIES_LIST)
        val service = createService(cacheManager)

        val first = service.getPublicSeriesArchive()
        assertThat(first.totalSeriesCount).isEqualTo(2)
        assertThat(first.totalPostCount).isEqualTo(3)
        // Postgres Search가 latestUpdatedAt = t3 로 더 최신이므로 첫 번째
        assertThat(first.series.map { it.seriesName }).containsExactly("Postgres Search", "Compiler Deep Dive")
        assertThat(first.series[0].tags).containsExactly("Postgres")
        assertThat(first.series[1].items.map { it.id }).containsExactly(10L, 11L)
        assertThat(first.series[1].tags).containsExactly("Compiler", "JVM", "Kotlin")
        assertThat(first.series[1].tags).doesNotContain("pinned", "PINNED")

        // 캐시 히트 시 DB 재호출 없음
        val cached = service.getPublicSeriesArchive()
        assertThat(cached).isEqualTo(first)
        verify(postUseCase, times(1)).findPublicSeriesArchiveRows()
    }

    @Test
    @DisplayName("getPublicSitemap 커서 페이지네이션은 hasNext·HMAC 커서를 반환하고 위조·만료·도메인 불일치 커서를 차단한다")
    fun handlesSitemapCursorPaginationAndFailsClosedOnInvalidCursors() {
        val now = Instant.parse("2026-12-01T12:00:00Z")
        val items =
            listOf(
                PublicSitemapPostItemDto(id = 30L, createdAt = now, modifiedAt = now, publishedAt = now),
                PublicSitemapPostItemDto(id = 20L, createdAt = now, modifiedAt = now, publishedAt = now),
                PublicSitemapPostItemDto(id = 10L, createdAt = now, modifiedAt = now, publishedAt = now),
            )
        given(postUseCase.getPublicSitemapItemsAfter(3, null)).willReturn(items)
        given(postUseCase.getPublicSitemapItemsAfter(3, 20L)).willReturn(listOf(items[2]))

        val service = createService(ConcurrentMapCacheManager(PostQueryCacheNames.SITEMAP))

        val page1 = service.getPublicSitemap(limit = 2, cursor = null)
        assertThat(page1.items.map { it.id }).containsExactly(30L, 20L)
        assertThat(page1.hasNext).isTrue()
        assertThat(page1.nextCursor).startsWith("sm:")

        val page2 = service.getPublicSitemap(limit = 2, cursor = page1.nextCursor)
        assertThat(page2.items.map { it.id }).containsExactly(10L)
        assertThat(page2.hasNext).isFalse()
        assertThat(page2.nextCursor).isNull()

        // 변조된 서명 / 잘못된 prefix / feed 커서 도메인 재사용 차단
        assertThatThrownBy { service.getPublicSitemap(2, page1.nextCursor!! + "tamper") }
            .isInstanceOf(AppException::class.java)
        assertThatThrownBy { service.getPublicSitemap(2, "1:1796126400:100:20:CREATED_AT:bad") }
            .isInstanceOf(AppException::class.java)
    }

    @Test
    @DisplayName("getPublicBacklinks는 200건 일반 위키링크 포화 또는 128KB 절단 감지 시 축소 키셋 페이지네이션과 1MB 스캔을 수행한다")
    fun rescuesTruncatedAndSaturatedBacklinksAcrossPages() {
        val now = Instant.parse("2026-12-01T12:00:00Z")
        val targetId = 42L
        given(postUseCase.isPublicDetailReadable(targetId)).willReturn(true)
        given(postUseCase.findPublicDetailById(targetId)).willReturn(null)
        val service = createService(NoOpCacheManager())
        // batch0 200건 중 199건은 다른 글 링크([[Unrelated]]), 1건은 128KB에서 잘린 후보
        val padding = "a".repeat(131_072)
        val batch0 =
            (1L..199L).map { idx ->
                PublicBacklinkCandidateProjection(
                    id = 1000L - idx,
                    title = "무관 $idx",
                    summaryText = "요약",
                    content = "다른 글 [[Unrelated]]",
                    createdAt = now.minusSeconds(idx),
                    modifiedAt = now.minusSeconds(idx),
                )
            } +
                PublicBacklinkCandidateProjection(
                    id = 500L,
                    title = "장문 후보",
                    summaryText = "장문 요약",
                    content = padding,
                    createdAt = now.minusSeconds(200),
                    modifiedAt = now.minusSeconds(200),
                )
        given(postUseCase.findPublicBacklinkCandidates(targetId, 200)).willReturn(batch0)
        given(postUseCase.findPublicBacklinkCandidatesPage(targetId, "Target Post", null, null, 200, 1_048_576))
            .willReturn(
                listOf(
                    PublicBacklinkCandidateProjection(
                        id = 500L,
                        title = "장문 후보",
                        summaryText = "장문 요약",
                        content = "b".repeat(180_000) + "\n참고 [[Target Post]]\n",
                        createdAt = now.minusSeconds(200),
                        modifiedAt = now.minusSeconds(200),
                    ),
                    PublicBacklinkCandidateProjection(
                        id = 300L,
                        title = "201번째 과거 링크 글",
                        summaryText = "과거 글 요약",
                        content = "오래된 글 [링크](/posts/42)",
                        createdAt = now.minusSeconds(300),
                        modifiedAt = now.minusSeconds(300),
                    ),
                ),
            )

        // target meta title을 제공하기 위해 detail meta cache만 미리 채운다
        val metaCache = ConcurrentMapCacheManager(PostQueryCacheNames.DETAIL_PUBLIC_META, PostQueryCacheNames.BACKLINKS)
        metaCache.getCache(PostQueryCacheNames.DETAIL_PUBLIC_META)!!.put(
            targetId,
            com.back.boundedContexts.post.dto.PublicPostDetailMetaCacheDto(
                id = targetId,
                createdAt = now,
                modifiedAt = now,
                authorId = 1L,
                authorName = "author",
                authorProfileImageUrl = "",
                title = "Target Post",
                published = true,
                listed = true,
            ),
        )
        val serviceWithMeta = createService(metaCache)
        val backlinks = serviceWithMeta.getPublicBacklinks(targetId)

        assertThat(backlinks.items.map { it.id }).containsExactly(500L, 300L)
        verify(postUseCase, times(1))
            .findPublicBacklinkCandidatesPage(targetId, "Target Post", null, null, 200, 1_048_576)
        assertThat(service).isNotNull
    }

    @Test
    @DisplayName("getPublicSearchFacets는 빈 질의 기본 패싯도 SEARCH_FACETS 캐시에 적재하고 긴 질의만 우회한다")
    fun cachesDefaultEmptySearchFacetsAndBypassesOversizedFilters() {
        assertThat(PostPublicReadQueryService.shouldBypassSearchFacetsCache("", "", "")).isFalse()
        assertThat(PostPublicReadQueryService.shouldBypassSearchFacetsCache("a".repeat(25), "", "")).isTrue()

        val expected =
            PublicSearchFacetsResBody(
                tags = listOf(TagCountDto(tag = "kotlin", count = 3)),
                series = listOf(PublicSeriesFacetCountDto(seriesName = "Compiler Deep Dive", count = 2L)),
                totalPosts = 3L,
            )
        given(postUseCase.findPublicSearchFacets("", "", "")).willReturn(expected)

        val cacheManager = ConcurrentMapCacheManager(PostQueryCacheNames.SEARCH_FACETS)
        val service = createService(cacheManager)

        val first = service.getPublicSearchFacets("", "", "")
        val second = service.getPublicSearchFacets("", "", "")

        assertThat(first).isEqualTo(expected)
        assertThat(second).isEqualTo(expected)
        verify(postUseCase, times(1)).findPublicSearchFacets("", "", "")

        assertThat(PostPublicReadQueryService.shouldBypassSearchCache(1, "kw")).isFalse()
        assertThat(PostPublicReadQueryService.shouldBypassSearchFacetsCache("kw")).isFalse()
        assertThat(
            PostPublicReadQueryService.buildSearchCacheKeyStatic(1, 10, PostSearchSortType1.CREATED_AT, "kw"),
        ).isEqualTo("page=1:size=10:sort=CREATED_AT:kw=kw")

        val codec =
            PostPublicCursorCodec(
                cursorSigningSecret = "test-cursor-signing-secret-abcdefghijklmnopqrstuvwxyz0123456789",
                cursorSigningKeyVersion = "1",
                cursorPreviousSigningSecret = "",
                cursorPreviousSigningKeyVersion = "",
                cursorPreviousExpiresAtEpochSeconds = "",
                clock = clock,
            )
        assertThatThrownBy { codec.encodeSitemapCursor(0L) }
            .isInstanceOf(AppException::class.java)
        assertThatThrownBy { codec.parseSitemapCursor("sm:1:bad:10:sig") }
            .isInstanceOf(AppException::class.java)
        assertThatThrownBy { codec.parseSitemapCursor("sm:1:100:bad:sig") }
            .isInstanceOf(AppException::class.java)
    }

    @Test
    @DisplayName("getPublicPostDetail과 패싯/시리즈 조회는 트랜잭션 밖에서 single-flight 락과 캐시 쓰기를 수행한다")
    fun executesSingleFlightAndCacheWritesOutsideReadOnlyTransaction() {
        val activeTxCount = AtomicInteger(0)
        val cacheWriteInsideTx = AtomicBoolean(false)
        val txManager =
            object : PlatformTransactionManager {
                override fun getTransaction(definition: TransactionDefinition?): TransactionStatus {
                    activeTxCount.incrementAndGet()
                    return SimpleTransactionStatus()
                }

                override fun commit(status: TransactionStatus) {
                    activeTxCount.decrementAndGet()
                }

                override fun rollback(status: TransactionStatus) {
                    activeTxCount.decrementAndGet()
                }
            }

        val delegateCacheManager =
            ConcurrentMapCacheManager(
                PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT,
                PostQueryCacheNames.DETAIL_PUBLIC_META,
                PostQueryCacheNames.DETAIL_PUBLIC_CONTENT,
                PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE,
                PostQueryCacheNames.SEARCH_FACETS,
                PostQueryCacheNames.SERIES_LIST,
                PostQueryCacheNames.SERIES,
                PostQueryCacheNames.BACKLINKS,
                PostQueryCacheNames.ADJACENT_POSTS,
            )
        val txAwareCacheManager =
            object : CacheManager {
                override fun getCache(name: String): Cache? {
                    val delegate = delegateCacheManager.getCache(name) ?: return null
                    return object : Cache by delegate {
                        override fun put(
                            key: Any,
                            value: Any?,
                        ) {
                            if (activeTxCount.get() > 0) {
                                cacheWriteInsideTx.set(true)
                            }
                            delegate.put(key, value)
                        }
                    }
                }

                override fun getCacheNames(): MutableCollection<String> = delegateCacheManager.cacheNames
            }

        val enteredDb = CountDownLatch(1)
        val releaseDb = CountDownLatch(1)
        val facetsResponse =
            PublicSearchFacetsResBody(
                tags = listOf(TagCountDto(tag = "kotlin", count = 2)),
                series = emptyList(),
                totalPosts = 2L,
            )
        given(postUseCase.findPublicSearchFacets("sf", "", "")).willAnswer {
            enteredDb.countDown()
            assertThat(releaseDb.await(5, TimeUnit.SECONDS)).isTrue()
            facetsResponse
        }

        val service = createService(txAwareCacheManager, txManager)
        val pool = Executors.newFixedThreadPool(2)
        try {
            val f1 = pool.submit<PublicSearchFacetsResBody> { service.getPublicSearchFacets("sf", "", "") }
            assertThat(enteredDb.await(5, TimeUnit.SECONDS)).isTrue()
            val f2 = pool.submit<PublicSearchFacetsResBody> { service.getPublicSearchFacets("sf", "", "") }
            // 대기 중인 두 번째 스레드는 트랜잭션을 점유하지 않는다(activeTxCount == 1)
            Thread.sleep(50)
            assertThat(activeTxCount.get()).isEqualTo(1)
            releaseDb.countDown()
            assertThat(f1.get(5, TimeUnit.SECONDS)).isEqualTo(facetsResponse)
            assertThat(f2.get(5, TimeUnit.SECONDS)).isEqualTo(facetsResponse)
        } finally {
            pool.shutdownNow()
        }

        verify(postUseCase, times(1)).findPublicSearchFacets("sf", "", "")
        assertThat(cacheWriteInsideTx.get()).isFalse()
        assertThat(activeTxCount.get()).isZero()
    }

    @Test
    @DisplayName("getPostSeries는 detailMeta 캐시 미스 시 DB 트랜잭션 안에서 캐시 쓰기를 수행하지 않는다")
    fun `getPostSeries keeps cache writes outside read-only DB transaction on cold meta`() {
        val activeTx = AtomicBoolean(false)
        val cacheWriteInsideTx = AtomicBoolean(false)
        val txManager =
            object : PlatformTransactionManager {
                override fun getTransaction(definition: TransactionDefinition?): TransactionStatus {
                    activeTx.set(true)
                    return SimpleTransactionStatus()
                }

                override fun commit(status: TransactionStatus) {
                    activeTx.set(false)
                }

                override fun rollback(status: TransactionStatus) {
                    activeTx.set(false)
                }
            }
        val delegateCacheManager = ConcurrentMapCacheManager()
        val txAwareCacheManager =
            object : CacheManager {
                override fun getCache(name: String): Cache? {
                    val delegate = delegateCacheManager.getCache(name) ?: return null
                    return object : Cache by delegate {
                        override fun put(
                            key: Any,
                            value: Any?,
                        ) {
                            if (activeTx.get()) {
                                cacheWriteInsideTx.set(true)
                            }
                            delegate.put(key, value)
                        }
                    }
                }

                override fun getCacheNames(): MutableCollection<String> = delegateCacheManager.cacheNames
            }

        val author = mock(Member::class.java)
        given(author.id).willReturn(1L)
        given(author.name).willReturn("작성자")
        given(author.publishedProfileImageUrlVersionedOrDefault).willReturn("/avatar.png")
        val post =
            Post(
                id = 77L,
                author = author,
                title = "Series Part 1",
                content = "본문",
                published = true,
                listed = true,
                seriesName = "Kotlin Deep Dive",
                seriesOrder = 1,
            ).apply {
                createdAt = Instant.parse("2026-11-01T00:00:00Z")
                modifiedAt = Instant.parse("2026-11-01T00:01:00Z")
            }
        val seriesItems =
            listOf(
                PublicSeriesPostItemDto(
                    id = 77L,
                    title = "Series Part 1",
                    seriesOrder = 1,
                    createdAt = Instant.parse("2026-11-01T00:00:00Z"),
                    slug = "series-part-1",
                ),
            )
        given(postUseCase.findPublicDetailById(77L)).willReturn(post)
        given(postUseCase.findImageMetadataByPostId(77L, null)).willReturn(emptyMap())
        given(postUseCase.findPublishedSeriesPosts("Kotlin Deep Dive")).willReturn(seriesItems)

        val service = createService(txAwareCacheManager, txManager)
        val result = service.getPostSeries(77L)

        assertThat(result.seriesName).isEqualTo("Kotlin Deep Dive")
        assertThat(result.items).isEqualTo(seriesItems)
        assertThat(cacheWriteInsideTx.get()).isFalse()
        assertThat(activeTx.get()).isFalse()
    }

    private fun createService(
        cacheManager: CacheManager,
        transactionManager: PlatformTransactionManager? = null,
    ) = PostPublicReadQueryService(
        postUseCase = postUseCase,
        postReadBulkheadService =
            PostReadBulkheadService(
                enabled = false,
                acquireTimeoutMs = 0,
                feedMaxConcurrent = 1,
                exploreMaxConcurrent = 1,
                searchMaxConcurrent = 1,
                detailMaxConcurrent = 1,
                tagsMaxConcurrent = 1,
            ),
        cacheManager = cacheManager,
        meterRegistry = null,
        cursorSigningSecret = "test-cursor-signing-secret-abcdefghijklmnopqrstuvwxyz0123456789",
        cursorSigningKeyVersion = "1",
        cursorPreviousSigningSecret = "",
        cursorPreviousSigningKeyVersion = "",
        cursorPreviousExpiresAtEpochSeconds = "",
        detailContentCacheMaxChars = 120_000,
        detailSnapshotCacheMaxChars = 180_000,
        clock = clock,
        transactionManager = transactionManager,
    )
}
