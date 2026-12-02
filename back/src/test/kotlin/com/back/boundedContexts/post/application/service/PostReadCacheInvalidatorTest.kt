package com.back.boundedContexts.post.application.service

import com.back.standard.dto.post.type1.PostSearchSortType1
import io.micrometer.core.instrument.simple.SimpleMeterRegistry
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.mockito.ArgumentMatchers
import org.mockito.Mockito.doAnswer
import org.mockito.Mockito.doThrow
import org.mockito.Mockito.mock
import org.mockito.Mockito.verify
import org.mockito.Mockito.`when`
import org.springframework.cache.Cache
import org.springframework.cache.CacheManager
import org.springframework.cache.concurrent.ConcurrentMapCacheManager
import org.springframework.data.redis.cache.RedisCacheConfiguration
import org.springframework.data.redis.cache.RedisCacheManager
import org.springframework.data.redis.cache.RedisCacheWriter
import java.nio.charset.StandardCharsets
import java.time.Duration

@DisplayName("PostReadCacheInvalidator 테스트")
class PostReadCacheInvalidatorTest {
    private val meterRegistry = SimpleMeterRegistry()
    private val cacheManager = newCacheManager()
    private val invalidator = PostReadCacheInvalidator(cacheManager, meterRegistry)

    @Test
    @DisplayName("작성자 표시 캐시 clear 실패는 호출자에게 전파하지 않고 실패 메트릭을 남긴다")
    fun authorInvalidationIsolatesCacheWriteFailure() {
        val failingCache = mock(Cache::class.java)
        doThrow(IllegalStateException("redis unavailable")).`when`(failingCache).clear()
        val succeedingCache = mock(Cache::class.java)
        val failingManager = mock(CacheManager::class.java)
        `when`(failingManager.getCache(PostQueryCacheNames.FEED)).thenReturn(failingCache)
        `when`(failingManager.getCache(PostQueryCacheNames.EXPLORE)).thenReturn(succeedingCache)
        val isolatedInvalidator = PostReadCacheInvalidator(failingManager, meterRegistry)

        isolatedInvalidator.invalidateAuthorRepresentation("test-redis-failure")

        assertThat(
            meterRegistry
                .find("post.read.cache.write.failure")
                .tag("cache", PostQueryCacheNames.FEED)
                .counter(),
        ).isNotNull
        assertThat(
            meterRegistry
                .find("post.read.cache.write.failure")
                .tag("cache", PostQueryCacheNames.FEED)
                .counter()!!
                .count(),
        ).isEqualTo(1.0)
        verify(succeedingCache).clear()
    }

    @Test
    @DisplayName("공개 글 변경은 hot feed, 모든 검색 결과, 영향 태그, 상세 캐시를 함께 축출한다")
    fun invalidatePublicPostReadCaches() {
        // given
        val callbackCalls = mutableListOf<Unit>()
        put(PostQueryCacheNames.FEED, "page=1:size=30:sort=CREATED_AT")
        put(PostQueryCacheNames.FEED, "page=1:size=30:sort=CREATED_AT_ASC")
        put(PostQueryCacheNames.FEED, "page=1:size=30:sort=HIT_COUNT")
        put(PostQueryCacheNames.FEED, "page=1:size=30:sort=LIKES_COUNT")
        put(PostQueryCacheNames.FEED, "page=2:size=10:sort=CREATED_AT")
        put(PostQueryCacheNames.EXPLORE, "page=1:size=30:sort=CREATED_AT:kw=_:tag=_")
        put(PostQueryCacheNames.EXPLORE, "page=1:size=30:sort=CREATED_AT_ASC:kw=_:tag=_")
        put(PostQueryCacheNames.EXPLORE, "page=1:size=30:sort=CREATED_AT:kw=_:tag=kotlin")
        put(PostQueryCacheNames.EXPLORE, "page=1:size=30:sort=CREATED_AT_ASC:kw=_:tag=kotlin")
        put(PostQueryCacheNames.EXPLORE, "page=3:size=10:sort=CREATED_AT_ASC:kw=_:tag=other")
        put(PostQueryCacheNames.FEED_CURSOR_FIRST, "size=30:sort=CREATED_AT")
        put(PostQueryCacheNames.FEED_CURSOR_FIRST, "size=30:sort=CREATED_AT_ASC")
        put(PostQueryCacheNames.FEED_CURSOR_FIRST, "size=30:sort=HIT_COUNT")
        put(PostQueryCacheNames.FEED_CURSOR_FIRST, "size=30:sort=LIKES_COUNT")
        put(PostQueryCacheNames.EXPLORE_CURSOR_FIRST, "size=30:sort=CREATED_AT:tag=kotlin")
        put(PostQueryCacheNames.EXPLORE_CURSOR_FIRST, "size=30:sort=CREATED_AT_ASC:tag=_")
        put(PostQueryCacheNames.EXPLORE_CURSOR_FIRST, "size=30:sort=CREATED_AT_ASC:tag=kotlin")
        put(PostQueryCacheNames.EXPLORE_CURSOR_FIRST, "size=30:sort=HIT_COUNT:tag=_")
        put(PostQueryCacheNames.EXPLORE_CURSOR_FIRST, "size=30:sort=LIKES_COUNT:tag=_")
        put(
            PostQueryCacheNames.BOOTSTRAP,
            PostPublicReadQueryService.buildBootstrapCacheKey(30, PostSearchSortType1.CREATED_AT, "Kotlin"),
        )
        put(
            PostQueryCacheNames.BOOTSTRAP,
            PostPublicReadQueryService.buildBootstrapCacheKey(30, PostSearchSortType1.CREATED_AT_ASC, ""),
        )
        put(
            PostQueryCacheNames.BOOTSTRAP,
            PostPublicReadQueryService.buildBootstrapCacheKey(30, PostSearchSortType1.CREATED_AT_ASC, "Kotlin"),
        )
        put(
            PostQueryCacheNames.BOOTSTRAP,
            PostPublicReadQueryService.buildBootstrapCacheKey(30, PostSearchSortType1.HIT_COUNT, ""),
        )
        put(
            PostQueryCacheNames.BOOTSTRAP,
            PostPublicReadQueryService.buildBootstrapCacheKey(30, PostSearchSortType1.LIKES_COUNT, ""),
        )
        val searchKeys =
            listOf(
                "page=1:size=30:sort=CREATED_AT:kw=kotlin",
                "page=2:size=16:sort=HIT_COUNT:kw=spring",
            )
        searchKeys.forEach { key ->
            put(PostQueryCacheNames.SEARCH, key)
            put(PostQueryCacheNames.SEARCH_NEGATIVE, key)
        }
        put(PostQueryCacheNames.TAGS, "public")
        put(PostQueryCacheNames.SITEMAP, 10000)
        put(PostQueryCacheNames.WIKILINK_CATALOG, "public")
        put(PostQueryCacheNames.BACKLINKS, 77L)
        put(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, 77L)
        put(PostQueryCacheNames.DETAIL_PUBLIC_META, 77L)
        put(PostQueryCacheNames.DETAIL_PUBLIC_CONTENT, 77L)
        put(PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE, 77L)
        put(PostQueryCacheNames.ADJACENT_POSTS, 77L)
        put(PostQueryCacheNames.SERIES_LIST, "public")
        put(PostQueryCacheNames.SEARCH_FACETS, "facets:kw=kotlin:tag=_:series=_")
        put(PostQueryCacheNames.SLUG_RESOLVE, "test-slug")

        // when
        invalidator.invalidate(
            PostReadCacheInvalidationRequest(
                postId = 77L,
                beforeTags = listOf("Kotlin"),
                afterTags = listOf("Spring"),
                scope = PostReadCacheInvalidationScope.PublicPostCreated,
                evictReason = "test-public",
            ),
        ) {
            callbackCalls += Unit
        }

        // then
        assertThat(callbackCalls).hasSize(1)
        assertThat(get(PostQueryCacheNames.FEED, "page=1:size=30:sort=CREATED_AT")).isNull()
        assertThat(get(PostQueryCacheNames.FEED, "page=1:size=30:sort=CREATED_AT_ASC")).isNull()
        assertThat(get(PostQueryCacheNames.FEED, "page=1:size=30:sort=HIT_COUNT")).isNull()
        assertThat(get(PostQueryCacheNames.FEED, "page=1:size=30:sort=LIKES_COUNT")).isNull()
        assertThat(get(PostQueryCacheNames.FEED, "page=2:size=10:sort=CREATED_AT")).isNull()
        assertThat(get(PostQueryCacheNames.EXPLORE, "page=1:size=30:sort=CREATED_AT:kw=_:tag=_")).isNull()
        assertThat(get(PostQueryCacheNames.EXPLORE, "page=1:size=30:sort=CREATED_AT_ASC:kw=_:tag=_")).isNull()
        assertThat(get(PostQueryCacheNames.EXPLORE, "page=1:size=30:sort=CREATED_AT:kw=_:tag=kotlin")).isNull()
        assertThat(get(PostQueryCacheNames.EXPLORE, "page=1:size=30:sort=CREATED_AT_ASC:kw=_:tag=kotlin")).isNull()
        assertThat(get(PostQueryCacheNames.EXPLORE, "page=3:size=10:sort=CREATED_AT_ASC:kw=_:tag=other")).isNull()
        assertThat(get(PostQueryCacheNames.FEED_CURSOR_FIRST, "size=30:sort=CREATED_AT")).isNull()
        assertThat(get(PostQueryCacheNames.FEED_CURSOR_FIRST, "size=30:sort=CREATED_AT_ASC")).isNull()
        assertThat(get(PostQueryCacheNames.FEED_CURSOR_FIRST, "size=30:sort=HIT_COUNT")).isNull()
        assertThat(get(PostQueryCacheNames.FEED_CURSOR_FIRST, "size=30:sort=LIKES_COUNT")).isNull()
        assertThat(get(PostQueryCacheNames.EXPLORE_CURSOR_FIRST, "size=30:sort=CREATED_AT:tag=kotlin")).isNull()
        assertThat(get(PostQueryCacheNames.EXPLORE_CURSOR_FIRST, "size=30:sort=CREATED_AT_ASC:tag=_")).isNull()
        assertThat(get(PostQueryCacheNames.EXPLORE_CURSOR_FIRST, "size=30:sort=CREATED_AT_ASC:tag=kotlin")).isNull()
        assertThat(get(PostQueryCacheNames.EXPLORE_CURSOR_FIRST, "size=30:sort=HIT_COUNT:tag=_")).isNull()
        assertThat(get(PostQueryCacheNames.EXPLORE_CURSOR_FIRST, "size=30:sort=LIKES_COUNT:tag=_")).isNull()
        assertThat(
            get(
                PostQueryCacheNames.BOOTSTRAP,
                PostPublicReadQueryService.buildBootstrapCacheKey(30, PostSearchSortType1.CREATED_AT, "Kotlin"),
            ),
        ).isNull()
        assertThat(
            get(
                PostQueryCacheNames.BOOTSTRAP,
                PostPublicReadQueryService.buildBootstrapCacheKey(30, PostSearchSortType1.CREATED_AT_ASC, ""),
            ),
        ).isNull()
        assertThat(
            get(
                PostQueryCacheNames.BOOTSTRAP,
                PostPublicReadQueryService.buildBootstrapCacheKey(30, PostSearchSortType1.CREATED_AT_ASC, "Kotlin"),
            ),
        ).isNull()
        assertThat(
            get(
                PostQueryCacheNames.BOOTSTRAP,
                PostPublicReadQueryService.buildBootstrapCacheKey(30, PostSearchSortType1.HIT_COUNT, ""),
            ),
        ).isNull()
        assertThat(
            get(
                PostQueryCacheNames.BOOTSTRAP,
                PostPublicReadQueryService.buildBootstrapCacheKey(30, PostSearchSortType1.LIKES_COUNT, ""),
            ),
        ).isNull()
        searchKeys.forEach { key ->
            assertThat(get(PostQueryCacheNames.SEARCH, key)).isNull()
            assertThat(get(PostQueryCacheNames.SEARCH_NEGATIVE, key)).isNull()
        }
        assertThat(get(PostQueryCacheNames.TAGS, "public")).isNull()
        assertThat(get(PostQueryCacheNames.SITEMAP, 10000)).isNull()
        assertThat(get(PostQueryCacheNames.WIKILINK_CATALOG, "public")).isNull()
        assertThat(get(PostQueryCacheNames.BACKLINKS, 77L)).isNull()
        assertThat(get(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, 77L)).isNull()
        assertThat(get(PostQueryCacheNames.DETAIL_PUBLIC_META, 77L)).isNull()
        assertThat(get(PostQueryCacheNames.DETAIL_PUBLIC_CONTENT, 77L)).isNull()
        assertThat(get(PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE, 77L)).isNull()
        assertThat(get(PostQueryCacheNames.ADJACENT_POSTS, 77L)).isNull()
        assertThat(get(PostQueryCacheNames.SERIES_LIST, "public")).isNull()
        assertThat(get(PostQueryCacheNames.SEARCH_FACETS, "facets:kw=kotlin:tag=_:series=_")).isNull()
        assertThat(get(PostQueryCacheNames.SLUG_RESOLVE, "test-slug")).isNull()
        assertThat(meterRegistry.find("post.read.cache.evict").counters()).isNotEmpty
    }

    @Test
    @DisplayName("postId 없는 상세 축출은 상세 캐시만 전체 clear하고 공개 태그 callback은 호출하지 않는다")
    fun invalidateAllDetailCachesWithoutTagEviction() {
        // given
        val callbackCalls = mutableListOf<Unit>()
        put(PostQueryCacheNames.FEED, "page=1:size=30:sort=CREATED_AT")
        put(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, 101L)
        put(PostQueryCacheNames.DETAIL_PUBLIC_META, 101L)
        put(PostQueryCacheNames.DETAIL_PUBLIC_CONTENT, 101L)
        put(PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE, 101L)
        put(PostQueryCacheNames.ADJACENT_POSTS, 101L)
        put(PostQueryCacheNames.SLUG_RESOLVE, "detail-slug")

        // when
        invalidator.invalidate(
            PostReadCacheInvalidationRequest(
                postId = null,
                beforeTags = emptyList(),
                afterTags = emptyList(),
                scope = PostReadCacheInvalidationScope.DetailOnly,
                evictReason = "test-detail-clear",
            ),
        ) {
            callbackCalls += Unit
        }

        // then
        assertThat(callbackCalls).isEmpty()
        assertThat(get(PostQueryCacheNames.FEED, "page=1:size=30:sort=CREATED_AT")).isEqualTo("cached")
        assertThat(get(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, 101L)).isNull()
        assertThat(get(PostQueryCacheNames.DETAIL_PUBLIC_META, 101L)).isNull()
        assertThat(get(PostQueryCacheNames.DETAIL_PUBLIC_CONTENT, 101L)).isNull()
        assertThat(get(PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE, 101L)).isNull()
        assertThat(get(PostQueryCacheNames.ADJACENT_POSTS, 101L)).isNull()
        assertThat(get(PostQueryCacheNames.SLUG_RESOLVE, "detail-slug")).isNull()
    }

    @Test
    @DisplayName("공개 상세 카운터 축출은 대상 postId의 snapshot과 meta만 제거하고 content 및 다른 글 캐시는 유지한다")
    fun invalidatePublicDetailCountersEvictsOnlyTargetSnapshotAndMeta() {
        put(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, 77L)
        put(PostQueryCacheNames.DETAIL_PUBLIC_META, 77L)
        put(PostQueryCacheNames.DETAIL_PUBLIC_CONTENT, 77L)
        put(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, 88L)
        put(PostQueryCacheNames.DETAIL_PUBLIC_META, 88L)
        put(PostQueryCacheNames.DETAIL_PUBLIC_CONTENT, 88L)

        invalidator.invalidatePublicDetailCounters(77L, "like")

        assertThat(get(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, 77L)).isNull()
        assertThat(get(PostQueryCacheNames.DETAIL_PUBLIC_META, 77L)).isNull()
        assertThat(get(PostQueryCacheNames.DETAIL_PUBLIC_CONTENT, 77L)).isEqualTo("cached")
        assertThat(get(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, 88L)).isEqualTo("cached")
        assertThat(get(PostQueryCacheNames.DETAIL_PUBLIC_META, 88L)).isEqualTo("cached")
        assertThat(get(PostQueryCacheNames.DETAIL_PUBLIC_CONTENT, 88L)).isEqualTo("cached")
        assertThat(
            meterRegistry
                .find("post.read.cache.evict")
                .tag("cache", PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT)
                .tag("scope", "key")
                .tag("reason", "like")
                .counter()
                ?.count(),
        ).isEqualTo(1.0)
        assertThat(
            meterRegistry
                .find("post.read.cache.evict")
                .tag("cache", PostQueryCacheNames.DETAIL_PUBLIC_META)
                .tag("scope", "key")
                .tag("reason", "like")
                .counter()
                ?.count(),
        ).isEqualTo(1.0)
    }

    @Test
    @DisplayName("ranked sort 단일 인자 오버로드는 ranked sort 엔트리만 축출하고 CREATED_AT는 보존한다")
    fun invalidateRankedSortHotPagesDefaultOverloadEvictsBothRankedSorts() {
        // given
        put(PostQueryCacheNames.FEED, "page=1:size=30:sort=CREATED_AT")
        put(PostQueryCacheNames.FEED, "page=1:size=30:sort=HIT_COUNT")
        put(PostQueryCacheNames.FEED, "page=2:size=30:sort=HIT_COUNT")
        put(PostQueryCacheNames.FEED, "page=1:size=30:sort=LIKES_COUNT")
        put(PostQueryCacheNames.FEED, "page=3:size=24:sort=LIKES_COUNT")
        put(PostQueryCacheNames.FEED_CURSOR_FIRST, "size=30:sort=HIT_COUNT")
        put(PostQueryCacheNames.FEED_CURSOR_FIRST, "size=30:sort=LIKES_COUNT")
        put(
            PostQueryCacheNames.BOOTSTRAP,
            PostPublicReadQueryService.buildBootstrapCacheKey(30, PostSearchSortType1.HIT_COUNT, ""),
        )
        put(
            PostQueryCacheNames.BOOTSTRAP,
            PostPublicReadQueryService.buildBootstrapCacheKey(30, PostSearchSortType1.LIKES_COUNT, ""),
        )
        put(PostQueryCacheNames.EXPLORE, "page=1:size=30:sort=HIT_COUNT:kw=_:tag=kotlin")

        // when
        invalidator.invalidateRankedSortHotPages("ranked-default")

        // then — CREATED_AT은 보존하고 HIT_COUNT/LIKES_COUNT ranked sort만 축출한다
        assertThat(get(PostQueryCacheNames.FEED, "page=1:size=30:sort=CREATED_AT")).isEqualTo("cached")
        assertThat(get(PostQueryCacheNames.FEED, "page=1:size=30:sort=HIT_COUNT")).isNull()
        assertThat(get(PostQueryCacheNames.FEED, "page=2:size=30:sort=HIT_COUNT")).isNull()
        assertThat(get(PostQueryCacheNames.FEED, "page=1:size=30:sort=LIKES_COUNT")).isNull()
        assertThat(get(PostQueryCacheNames.FEED, "page=3:size=24:sort=LIKES_COUNT")).isNull()
        assertThat(get(PostQueryCacheNames.FEED_CURSOR_FIRST, "size=30:sort=HIT_COUNT")).isNull()
        assertThat(get(PostQueryCacheNames.FEED_CURSOR_FIRST, "size=30:sort=LIKES_COUNT")).isNull()
        assertThat(
            get(
                PostQueryCacheNames.BOOTSTRAP,
                PostPublicReadQueryService.buildBootstrapCacheKey(30, PostSearchSortType1.HIT_COUNT, ""),
            ),
        ).isNull()
        assertThat(
            get(
                PostQueryCacheNames.BOOTSTRAP,
                PostPublicReadQueryService.buildBootstrapCacheKey(30, PostSearchSortType1.LIKES_COUNT, ""),
            ),
        ).isNull()
        assertThat(get(PostQueryCacheNames.EXPLORE, "page=1:size=30:sort=HIT_COUNT:kw=_:tag=kotlin")).isNull()
    }

    @Test
    @DisplayName("ranked sort 무효화는 ranked 대상이 없으면 실패한다")
    fun invalidateRankedSortHotPagesRejectsNonRankedSorts() {
        assertThatThrownBy {
            invalidator.invalidateRankedSortHotPages(
                "invalid",
                listOf(PostSearchSortType1.CREATED_AT),
            )
        }.isInstanceOf(IllegalArgumentException::class.java)
            .hasMessageContaining("HIT_COUNT and/or LIKES_COUNT")

        assertThatThrownBy {
            invalidator.invalidateRankedSortHotPages("invalid", emptyList())
        }.isInstanceOf(IllegalArgumentException::class.java)
            .hasMessageContaining("HIT_COUNT and/or LIKES_COUNT")
    }

    @Test
    @DisplayName("ranked sort 무효화는 targetSorts만 제거하고 CREATED_AT, 기본 BOOTSTRAP, SEARCH_NEGATIVE 캐시는 보존한다")
    fun invalidateRankedSortHotPagesEvictsOnlyTargetSorts() {
        // given
        put(PostQueryCacheNames.FEED, "page=1:size=30:sort=CREATED_AT")
        put(PostQueryCacheNames.FEED, "page=1:size=30:sort=HIT_COUNT")
        put(PostQueryCacheNames.FEED, "page=2:size=16:sort=HIT_COUNT")
        put(PostQueryCacheNames.FEED, "page=1:size=30:sort=LIKES_COUNT")
        put(PostQueryCacheNames.EXPLORE, "page=1:size=30:sort=CREATED_AT:kw=_:tag=_")
        put(PostQueryCacheNames.EXPLORE, "page=1:size=30:sort=HIT_COUNT:kw=_:tag=kotlin")
        put(PostQueryCacheNames.FEED_CURSOR_FIRST, "size=30:sort=CREATED_AT")
        put(PostQueryCacheNames.FEED_CURSOR_FIRST, "size=12:sort=HIT_COUNT")
        put(PostQueryCacheNames.FEED_CURSOR_FIRST, "size=30:sort=LIKES_COUNT")
        put(PostQueryCacheNames.EXPLORE_CURSOR_FIRST, "size=12:sort=HIT_COUNT:tag=kotlin")
        put(
            PostQueryCacheNames.BOOTSTRAP,
            PostPublicReadQueryService.buildBootstrapCacheKey(30, PostSearchSortType1.CREATED_AT, ""),
        )
        put(
            PostQueryCacheNames.BOOTSTRAP,
            PostPublicReadQueryService.buildBootstrapCacheKey(12, PostSearchSortType1.HIT_COUNT, "Kotlin"),
        )
        put(
            PostQueryCacheNames.BOOTSTRAP,
            PostPublicReadQueryService.buildBootstrapCacheKey(30, PostSearchSortType1.LIKES_COUNT, ""),
        )
        put(PostQueryCacheNames.SEARCH, "page=1:size=30:sort=HIT_COUNT:kw=kotlin")
        put(PostQueryCacheNames.SEARCH_NEGATIVE, "page=1:size=30:sort=LIKES_COUNT:kw=missing")

        // when — hit path: HIT_COUNT only
        invalidator.invalidateRankedSortHotPages("hit", listOf(PostSearchSortType1.HIT_COUNT))

        // then — HIT_COUNT만 무효화되고 CREATED_AT, LIKES_COUNT, 기본 BOOTSTRAP, SEARCH_NEGATIVE는 유지된다
        assertThat(get(PostQueryCacheNames.FEED, "page=1:size=30:sort=CREATED_AT")).isEqualTo("cached")
        assertThat(get(PostQueryCacheNames.FEED, "page=1:size=30:sort=HIT_COUNT")).isNull()
        assertThat(get(PostQueryCacheNames.FEED, "page=2:size=16:sort=HIT_COUNT")).isNull()
        assertThat(get(PostQueryCacheNames.FEED, "page=1:size=30:sort=LIKES_COUNT")).isEqualTo("cached")
        assertThat(get(PostQueryCacheNames.FEED_CURSOR_FIRST, "size=30:sort=CREATED_AT")).isEqualTo("cached")
        assertThat(get(PostQueryCacheNames.FEED_CURSOR_FIRST, "size=12:sort=HIT_COUNT")).isNull()
        assertThat(get(PostQueryCacheNames.FEED_CURSOR_FIRST, "size=30:sort=LIKES_COUNT")).isEqualTo("cached")
        assertThat(
            get(
                PostQueryCacheNames.BOOTSTRAP,
                PostPublicReadQueryService.buildBootstrapCacheKey(30, PostSearchSortType1.CREATED_AT, ""),
            ),
        ).isEqualTo("cached")
        assertThat(
            get(
                PostQueryCacheNames.BOOTSTRAP,
                PostPublicReadQueryService.buildBootstrapCacheKey(12, PostSearchSortType1.HIT_COUNT, "Kotlin"),
            ),
        ).isNull()
        assertThat(
            get(
                PostQueryCacheNames.BOOTSTRAP,
                PostPublicReadQueryService.buildBootstrapCacheKey(30, PostSearchSortType1.LIKES_COUNT, ""),
            ),
        ).isEqualTo("cached")
        assertThat(get(PostQueryCacheNames.EXPLORE, "page=1:size=30:sort=CREATED_AT:kw=_:tag=_")).isEqualTo("cached")
        assertThat(get(PostQueryCacheNames.EXPLORE, "page=1:size=30:sort=HIT_COUNT:kw=_:tag=kotlin")).isNull()
        assertThat(get(PostQueryCacheNames.EXPLORE_CURSOR_FIRST, "size=12:sort=HIT_COUNT:tag=kotlin")).isNull()
        assertThat(get(PostQueryCacheNames.SEARCH, "page=1:size=30:sort=HIT_COUNT:kw=kotlin")).isNull()
        assertThat(get(PostQueryCacheNames.SEARCH_NEGATIVE, "page=1:size=30:sort=LIKES_COUNT:kw=missing")).isEqualTo("cached")

        // given — add likes explore entry
        put(PostQueryCacheNames.FEED, "page=4:size=30:sort=LIKES_COUNT")
        put(PostQueryCacheNames.EXPLORE, "page=1:size=30:sort=LIKES_COUNT:kw=_:tag=spring")

        // when — like path: LIKES_COUNT only
        invalidator.invalidateRankedSortHotPages("like", listOf(PostSearchSortType1.LIKES_COUNT))

        // then
        assertThat(get(PostQueryCacheNames.FEED, "page=1:size=30:sort=LIKES_COUNT")).isNull()
        assertThat(get(PostQueryCacheNames.FEED, "page=4:size=30:sort=LIKES_COUNT")).isNull()
        assertThat(get(PostQueryCacheNames.FEED, "page=1:size=30:sort=CREATED_AT")).isEqualTo("cached")
        assertThat(get(PostQueryCacheNames.EXPLORE, "page=1:size=30:sort=LIKES_COUNT:kw=_:tag=spring")).isNull()
        assertThat(get(PostQueryCacheNames.SEARCH_NEGATIVE, "page=1:size=30:sort=LIKES_COUNT:kw=missing")).isEqualTo("cached")
    }

    @Test
    @DisplayName("RedisCache ranked sort 무효화는 캐시별 키 형식에 맞는 단일 패턴만 clean 호출한다")
    @Suppress("DEPRECATION")
    fun invalidateRankedSortHotPagesUsesSingleShapeMatchedPatternPerRedisCache() {
        val store = LinkedHashMap<String, ByteArray>()
        val cleanedPatterns = mutableListOf<Pair<String, String>>()
        val redisWriter = mock(RedisCacheWriter::class.java)
        doAnswer { invocation ->
            val key = String(invocation.getArgument<ByteArray>(1), StandardCharsets.UTF_8)
            store[key] = invocation.getArgument(2)
            null
        }.`when`(redisWriter).put(
            ArgumentMatchers.anyString(),
            ArgumentMatchers.any(ByteArray::class.java),
            ArgumentMatchers.any(ByteArray::class.java),
            ArgumentMatchers.nullable(Duration::class.java),
        )
        doAnswer { invocation ->
            val cacheName = invocation.getArgument<String>(0)
            val pattern = String(invocation.getArgument<ByteArray>(1), StandardCharsets.UTF_8)
            cleanedPatterns += cacheName to pattern
            val regex = Regex("^" + pattern.split('*').joinToString(".*", transform = Regex::escape) + "$")
            store.keys.removeIf { regex.matches(it) }
            null
        }.`when`(redisWriter).clean(
            ArgumentMatchers.anyString(),
            ArgumentMatchers.any(ByteArray::class.java),
        )

        val redisCacheManager =
            RedisCacheManager
                .builder(redisWriter)
                .cacheDefaults(RedisCacheConfiguration.defaultCacheConfig())
                .build()
        val redisInvalidator = PostReadCacheInvalidator(redisCacheManager, SimpleMeterRegistry())

        redisCacheManager.getCache(PostQueryCacheNames.ITEMS)!!.put("page=1:size=30:sort=CREATED_AT:kw=_", "v")
        redisCacheManager.getCache(PostQueryCacheNames.ITEMS)!!.put("page=1:size=30:sort=HIT_COUNT:kw=_", "v")
        redisCacheManager.getCache(PostQueryCacheNames.FEED)!!.put("page=1:size=30:sort=CREATED_AT", "v")
        redisCacheManager.getCache(PostQueryCacheNames.FEED)!!.put("page=2:size=30:sort=HIT_COUNT", "v")
        redisCacheManager.getCache(PostQueryCacheNames.FEED_CURSOR_FIRST)!!.put("size=30:sort=CREATED_AT", "v")
        redisCacheManager.getCache(PostQueryCacheNames.FEED_CURSOR_FIRST)!!.put("size=30:sort=HIT_COUNT", "v")
        redisCacheManager.getCache(PostQueryCacheNames.BOOTSTRAP)!!.put(
            PostPublicReadQueryService.buildBootstrapCacheKey(30, PostSearchSortType1.CREATED_AT, ""),
            "v",
        )
        redisCacheManager.getCache(PostQueryCacheNames.BOOTSTRAP)!!.put(
            PostPublicReadQueryService.buildBootstrapCacheKey(30, PostSearchSortType1.HIT_COUNT, "Kotlin"),
            "v",
        )
        redisCacheManager.getCache(PostQueryCacheNames.EXPLORE)!!.put("page=1:size=30:sort=HIT_COUNT:kw=_:tag=kotlin", "v")
        redisCacheManager.getCache(PostQueryCacheNames.EXPLORE)!!.put("page=1:size=30:sort=LIKES_COUNT:kw=_:tag=kotlin", "v")
        redisCacheManager.getCache(PostQueryCacheNames.EXPLORE_CURSOR_FIRST)!!.put("size=30:sort=HIT_COUNT:tag=kotlin", "v")
        redisCacheManager.getCache(PostQueryCacheNames.SEARCH)!!.put("page=1:size=30:sort=HIT_COUNT:kw=kotlin", "v")
        redisCacheManager.getCache(PostQueryCacheNames.SEARCH_NEGATIVE)!!.put("page=1:size=30:sort=HIT_COUNT:kw=missing", "v")

        redisInvalidator.invalidateRankedSortHotPages("hit", listOf(PostSearchSortType1.HIT_COUNT))

        assertThat(cleanedPatterns).containsExactly(
            PostQueryCacheNames.ITEMS to "${PostQueryCacheNames.ITEMS}::*:sort=HIT_COUNT:*",
            PostQueryCacheNames.FEED to "${PostQueryCacheNames.FEED}::*:sort=HIT_COUNT",
            PostQueryCacheNames.FEED_CURSOR_FIRST to "${PostQueryCacheNames.FEED_CURSOR_FIRST}::*:sort=HIT_COUNT",
            PostQueryCacheNames.BOOTSTRAP to "${PostQueryCacheNames.BOOTSTRAP}::*:sort=HIT_COUNT:*",
            PostQueryCacheNames.EXPLORE to "${PostQueryCacheNames.EXPLORE}::*:sort=HIT_COUNT:*",
            PostQueryCacheNames.EXPLORE_CURSOR_FIRST to "${PostQueryCacheNames.EXPLORE_CURSOR_FIRST}::*:sort=HIT_COUNT:*",
            PostQueryCacheNames.SEARCH to "${PostQueryCacheNames.SEARCH}::*:sort=HIT_COUNT:*",
        )
        assertThat(store.keys).containsExactly(
            "${PostQueryCacheNames.ITEMS}::page=1:size=30:sort=CREATED_AT:kw=_",
            "${PostQueryCacheNames.FEED}::page=1:size=30:sort=CREATED_AT",
            "${PostQueryCacheNames.FEED_CURSOR_FIRST}::size=30:sort=CREATED_AT",
            "${PostQueryCacheNames.BOOTSTRAP}::size=30:sort=CREATED_AT:tag=_",
            "${PostQueryCacheNames.EXPLORE}::page=1:size=30:sort=LIKES_COUNT:kw=_:tag=kotlin",
            "${PostQueryCacheNames.SEARCH_NEGATIVE}::page=1:size=30:sort=HIT_COUNT:kw=missing",
        )
    }

    @Test
    @DisplayName("작성자 표시 변경은 공개 응답 캐시를 전체 clear한다")
    fun invalidateAuthorRepresentationClearsPublicResponseCaches() {
        // given
        put(PostQueryCacheNames.ADMIN_POSTS_FIRST_PAGE, "page=3:size=20:sort=CREATED_AT")
        put(PostQueryCacheNames.FEED, "page=9:size=99:sort=CREATED_AT")
        put(PostQueryCacheNames.EXPLORE, "page=4:size=15:sort=CREATED_AT:kw=_:tag=spring")
        put(PostQueryCacheNames.FEED_CURSOR_FIRST, "size=45:sort=CREATED_AT")
        put(PostQueryCacheNames.EXPLORE_CURSOR_FIRST, "size=45:sort=CREATED_AT:tag=kotlin")
        put(PostQueryCacheNames.BOOTSTRAP, PostPublicReadQueryService.buildBootstrapCacheKey(45, PostSearchSortType1.CREATED_AT, "Kotlin"))
        put(PostQueryCacheNames.SEARCH, "page=2:size=25:sort=CREATED_AT:kw=author")
        put(PostQueryCacheNames.SEARCH_NEGATIVE, "page=2:size=25:sort=CREATED_AT:kw=missing")
        put(PostQueryCacheNames.TAGS, "public")
        put(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, 201L)
        put(PostQueryCacheNames.DETAIL_PUBLIC_META, 201L)
        put(PostQueryCacheNames.DETAIL_PUBLIC_CONTENT, 201L)
        put(PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE, 201L)

        // when
        invalidator.invalidateAuthorRepresentation("test-author")

        // then
        assertThat(get(PostQueryCacheNames.ADMIN_POSTS_FIRST_PAGE, "page=3:size=20:sort=CREATED_AT")).isNull()
        assertThat(get(PostQueryCacheNames.FEED, "page=9:size=99:sort=CREATED_AT")).isNull()
        assertThat(get(PostQueryCacheNames.EXPLORE, "page=4:size=15:sort=CREATED_AT:kw=_:tag=spring")).isNull()
        assertThat(get(PostQueryCacheNames.FEED_CURSOR_FIRST, "size=45:sort=CREATED_AT")).isNull()
        assertThat(get(PostQueryCacheNames.EXPLORE_CURSOR_FIRST, "size=45:sort=CREATED_AT:tag=kotlin")).isNull()
        assertThat(
            get(
                PostQueryCacheNames.BOOTSTRAP,
                PostPublicReadQueryService.buildBootstrapCacheKey(45, PostSearchSortType1.CREATED_AT, "Kotlin"),
            ),
        ).isNull()
        assertThat(get(PostQueryCacheNames.SEARCH, "page=2:size=25:sort=CREATED_AT:kw=author")).isNull()
        assertThat(get(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, 201L)).isNull()
        assertThat(get(PostQueryCacheNames.DETAIL_PUBLIC_META, 201L)).isNull()
        assertThat(get(PostQueryCacheNames.DETAIL_PUBLIC_CONTENT, 201L)).isNull()
        assertThat(get(PostQueryCacheNames.SEARCH_NEGATIVE, "page=2:size=25:sort=CREATED_AT:kw=missing")).isEqualTo("cached")
        assertThat(get(PostQueryCacheNames.TAGS, "public")).isEqualTo("cached")
        assertThat(get(PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE, 201L)).isEqualTo("cached")
    }

    @Test
    @DisplayName("비표준 nativeCache 구현체는 ranked sort 무효화 시 clear fallback을 수행한다")
    fun invalidateRankedSortHotPagesFallsBackToClearForOpaqueCache() {
        var clearedCount = 0
        val opaqueCache =
            object : org.springframework.cache.Cache {
                override fun getName(): String = PostQueryCacheNames.FEED

                override fun getNativeCache(): Any = Any()

                override fun get(key: Any) = null

                override fun <T : Any> get(
                    key: Any,
                    type: Class<T>?,
                ): T? = null

                override fun <T : Any> get(
                    key: Any,
                    valueLoader: java.util.concurrent.Callable<T>,
                ): T? = null

                override fun put(
                    key: Any,
                    value: Any?,
                ) = Unit

                override fun evict(key: Any) = Unit

                override fun clear() {
                    clearedCount++
                }
            }
        val opaqueManager =
            org.springframework.cache.support.SimpleCacheManager().apply {
                setCaches(listOf(opaqueCache))
                initializeCaches()
            }
        val opaqueInvalidator = PostReadCacheInvalidator(opaqueManager, meterRegistry)

        opaqueInvalidator.invalidateRankedSortHotPages("opaque", listOf(PostSearchSortType1.HIT_COUNT))

        assertThat(clearedCount).isEqualTo(1)
        assertThat(
            meterRegistry
                .find("post.read.cache.evict")
                .tag("cache", PostQueryCacheNames.FEED)
                .tag("scope", "clear")
                .tag("reason", "opaque")
                .counter()
                ?.count(),
        ).isEqualTo(1.0)
    }

    @Test
    @DisplayName("SERIES 캐시는 지정된 시리즈 키만 정밀 무효화하고 작성자 변경·미지정 공개 변경 시 전체 비운다")
    fun evictsSeriesCacheByTargetNamesAndClearsOnAuthorChange() {
        val alphaKey = PostPublicReadQueryService.buildSeriesCacheKey("Compiler Alpha")
        val betaKey = PostPublicReadQueryService.buildSeriesCacheKey("Compiler Beta")
        put(PostQueryCacheNames.SERIES, alphaKey)
        put(PostQueryCacheNames.SERIES, betaKey)
        put(PostQueryCacheNames.SERIES_LIST, "public")

        invalidator.invalidate(
            PostReadCacheInvalidationRequest(
                postId = 77L,
                seriesNames = listOf("Compiler Alpha"),
                clearSeriesOnPublicWrite = false,
                scope = PostReadCacheInvalidationScope.PublicPostCreated,
                evictReason = "modify-series",
            ),
        )

        assertThat(get(PostQueryCacheNames.SERIES, alphaKey)).isNull()
        assertThat(get(PostQueryCacheNames.SERIES, betaKey)).isEqualTo("cached")
        assertThat(get(PostQueryCacheNames.SERIES_LIST, "public")).isNull()

        invalidator.invalidateAuthorRepresentation("author-profile")
        assertThat(get(PostQueryCacheNames.SERIES, betaKey)).isNull()
    }

    @Test
    @DisplayName("SERIES 캐시는 seriesNames가 있어도 clearSeriesOnPublicWrite가 true면 전체 캐시를 비운다")
    fun clearsEntireSeriesCacheWhenClearFlagIsSetAlongsideSeriesNames() {
        val alphaKey = PostPublicReadQueryService.buildSeriesCacheKey("Compiler Alpha")
        val betaKey = PostPublicReadQueryService.buildSeriesCacheKey("Compiler Beta")
        put(PostQueryCacheNames.SERIES, alphaKey)
        put(PostQueryCacheNames.SERIES, betaKey)

        invalidator.invalidate(
            PostReadCacheInvalidationRequest(
                postId = 77L,
                seriesNames = listOf("Compiler Alpha"),
                clearSeriesOnPublicWrite = true,
                scope = PostReadCacheInvalidationScope.PublicPostCreated,
                evictReason = "clear-priority",
            ),
        )

        assertThat(get(PostQueryCacheNames.SERIES, alphaKey)).isNull()
        assertThat(get(PostQueryCacheNames.SERIES, betaKey)).isNull()
    }

    @Test
    @DisplayName("배치 detail 무효화는 대상 postIds 키만 제거하고 다른 상세 캐시를 유지한다")
    fun evictsExplicitBatchDetailIdsWithoutClearingUnrelatedDetails() {
        put(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, 10L)
        put(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, 20L)
        put(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, 30L)

        invalidator.invalidate(
            PostReadCacheInvalidationRequest(
                postId = 10L,
                postIds = listOf(10L, 20L),
                clearSeriesOnPublicWrite = false,
                scope = PostReadCacheInvalidationScope.DetailOnly,
                evictReason = "bulk-action",
            ),
        )

        assertThat(get(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, 10L)).isNull()
        assertThat(get(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, 20L)).isNull()
        assertThat(get(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, 30L)).isEqualTo("cached")
    }

    @Test
    @DisplayName("AdminPostListOnly 범위 무효화는 SLUG_RESOLVE 공개 캐시를 보존한다")
    fun adminPostListOnlyPreservesSlugResolveCache() {
        put(PostQueryCacheNames.ADMIN_POSTS_FIRST_PAGE, "page=1")
        put(PostQueryCacheNames.SLUG_RESOLVE, "keep-slug")

        invalidator.invalidate(
            PostReadCacheInvalidationRequest(
                postId = 10L,
                scope = PostReadCacheInvalidationScope.AdminPostListOnly,
                evictReason = "admin-only",
            ),
        )

        assertThat(get(PostQueryCacheNames.ADMIN_POSTS_FIRST_PAGE, "page=1")).isNull()
        assertThat(get(PostQueryCacheNames.SLUG_RESOLVE, "keep-slug")).isEqualTo("cached")
    }

    private fun put(
        cacheName: String,
        key: Any,
    ) {
        cacheManager.getCache(cacheName)!!.put(key, "cached")
    }

    private fun get(
        cacheName: String,
        key: Any,
    ): Any? = cacheManager.getCache(cacheName)!!.get(key)?.get()

    private fun newCacheManager(): CacheManager =
        ConcurrentMapCacheManager(
            PostQueryCacheNames.ADMIN_POSTS_FIRST_PAGE,
            PostQueryCacheNames.FEED,
            PostQueryCacheNames.ITEMS,
            PostQueryCacheNames.EXPLORE,
            PostQueryCacheNames.FEED_CURSOR_FIRST,
            PostQueryCacheNames.EXPLORE_CURSOR_FIRST,
            PostQueryCacheNames.BOOTSTRAP,
            PostQueryCacheNames.SEARCH,
            PostQueryCacheNames.SEARCH_NEGATIVE,
            PostQueryCacheNames.SEARCH_FACETS,
            PostQueryCacheNames.TAGS,
            PostQueryCacheNames.SITEMAP,
            PostQueryCacheNames.WIKILINK_CATALOG,
            PostQueryCacheNames.BACKLINKS,
            PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT,
            PostQueryCacheNames.DETAIL_PUBLIC_META,
            PostQueryCacheNames.DETAIL_PUBLIC_CONTENT,
            PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE,
            PostQueryCacheNames.ADJACENT_POSTS,
            PostQueryCacheNames.SERIES,
            PostQueryCacheNames.SERIES_LIST,
            PostQueryCacheNames.SLUG_RESOLVE,
        )
}
