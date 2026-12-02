package com.back.global.redisCache.config

import com.back.boundedContexts.post.application.service.PostQueryCacheNames
import com.back.boundedContexts.post.dto.AdjacentPostsDto
import com.back.boundedContexts.post.dto.CursorFeedPageDto
import com.back.boundedContexts.post.dto.FeedPostDto
import com.back.boundedContexts.post.dto.PostDto
import com.back.boundedContexts.post.dto.PostImageMetadataDto
import com.back.boundedContexts.post.dto.PublicPostDetailMetaCacheDto
import com.back.boundedContexts.post.dto.PublicPostDetailSnapshotCacheDto
import com.back.boundedContexts.post.dto.PublicPostsBootstrapDto
import com.back.boundedContexts.post.dto.TagCountDto
import com.back.boundedContexts.post.model.PostSummarySource
import com.back.standard.dto.page.PageDto
import com.back.standard.dto.page.PageableDto
import com.back.support.BaseSeededIntegrationTest
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.cache.CacheManager
import org.springframework.data.redis.connection.RedisConnectionFactory
import java.nio.charset.StandardCharsets
import java.time.Instant
import java.util.TreeMap

/**
 * Spring Data Redis 4.x의 RedisCacheWriter 기본값은 put/evict/clear를 비동기(fire-and-forget)로 적용한다.
 * 이 저장소의 read cache 무효화 경로는 동기 적용을 전제로 한다. 쓰기 직후의 read가 최신이어야 하고
 * (read-your-write), evict 실패는 예외로 드러나 task가 재시도돼야 한다. 비동기 기본값에서는 두 전제가
 * 모두 조용히 깨진다. RedisCacheConfig가 immediateWrites를 유지하는지 이 계약으로 고정한다. (issue #1533)
 */
@DisplayName("Redis cache 즉시 쓰기 계약 테스트")
class RedisCacheImmediateWriteIntegrationTest : BaseSeededIntegrationTest() {
    @Autowired
    private lateinit var cacheManager: CacheManager

    @Autowired
    private lateinit var redisConnectionFactory: RedisConnectionFactory

    @Test
    @DisplayName("evict가 반환된 직후의 조회는 캐시 미스여야 한다")
    fun `evict is visible to the immediately following read`() {
        val cache = cacheManager.getCache(CACHE_NAME) ?: error("cache $CACHE_NAME is missing")
        val key = "immediate-write-evict-${System.nanoTime()}"

        repeat(REPEATS) {
            cache.put(key, "value")
            assertThat(cache.get(key)?.get())
                .describedAs("put은 반환 직후 조회에 보여야 한다 (RedisCacheWriter immediateWrites)")
                .isEqualTo("value")

            cache.evict(key)

            assertThat(cache.get(key))
                .describedAs("evict는 반환 직후 조회에 보여야 한다 (RedisCacheWriter immediateWrites)")
                .isNull()
        }
    }

    @Test
    @DisplayName("clear가 반환된 직후의 조회는 캐시 미스여야 한다")
    fun `clear is visible to the immediately following read`() {
        val cache = cacheManager.getCache(CACHE_NAME) ?: error("cache $CACHE_NAME is missing")
        val key = "immediate-write-clear-${System.nanoTime()}"

        repeat(REPEATS) {
            cache.put(key, "value")
            assertThat(cache.get(key)?.get())
                .describedAs("put은 반환 직후 조회에 보여야 한다 (RedisCacheWriter immediateWrites)")
                .isEqualTo("value")

            cache.clear()

            assertThat(cache.get(key))
                .describedAs("clear는 반환 직후 조회에 보여야 한다 (RedisCacheWriter immediateWrites)")
                .isNull()
        }
    }

    @Test
    @DisplayName("Wave 3 호환: Redis GenericJacksonJsonRedisSerializer는 slug 포함 DTO 및 레거시 알 수 없는 필드를 복원한다")
    fun `redis polymorphic serializer supports Wave 3 slug DTOs and unknown legacy cache fields`() {
        val metaCache = cacheManager.getCache(PostQueryCacheNames.DETAIL_PUBLIC_META) ?: error("meta cache missing")
        val snapshotCache = cacheManager.getCache(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT) ?: error("snapshot cache missing")
        val feedCache = cacheManager.getCache(PostQueryCacheNames.FEED) ?: error("feed cache missing")
        val feedCursorCache = cacheManager.getCache(PostQueryCacheNames.FEED_CURSOR_FIRST) ?: error("feed cursor cache missing")
        val bootstrapCache = cacheManager.getCache(PostQueryCacheNames.BOOTSTRAP) ?: error("bootstrap cache missing")
        val adjacentCache = cacheManager.getCache(PostQueryCacheNames.ADJACENT_POSTS) ?: error("adjacent cache missing")
        val itemsCache = cacheManager.getCache(PostQueryCacheNames.ITEMS) ?: error("items cache missing")
        val slugResolveCache = cacheManager.getCache(PostQueryCacheNames.SLUG_RESOLVE) ?: error("slug resolve cache missing")

        val sampleFeed =
            FeedPostDto(
                id = 701L,
                createdAt = Instant.parse("2026-01-01T00:00:00Z"),
                modifiedAt = Instant.parse("2026-01-01T00:01:00Z"),
                publishedAt = Instant.parse("2026-01-01T00:00:00Z"),
                authorId = 1L,
                authorName = "작성자",
                authorProfileImgUrl = "",
                title = "제목",
                summary = "요약",
                summarySource = PostSummarySource.EXTRACTED,
                tags = listOf("kotlin"),
                category = listOf("backend"),
                published = true,
                listed = true,
                likesCount = 1,
                hitCount = 2,
                slug = "wave3-feed-slug",
            )
        val samplePost =
            PostDto(
                id = 702L,
                createdAt = Instant.parse("2026-01-01T00:00:00Z"),
                modifiedAt = Instant.parse("2026-01-01T00:01:00Z"),
                authorId = 1L,
                authorName = "작성자",
                authorProfileImgUrl = "",
                title = "제목",
                summary = "요약",
                version = 0L,
                published = true,
                listed = true,
                likesCount = 1,
                hitCount = 2,
                slug = "wave3-post-slug",
            )
        val sampleImageMetadata =
            TreeMap<String, PostImageMetadataDto>().apply {
                put(
                    "/post/api/v1/images/posts/2026/12/hero.webp",
                    PostImageMetadataDto(width = 1600, height = 900, thumbHash = "1QcSHQRnh493V4dIh4eXh1h4kJ8"),
                )
                put(
                    "/post/api/v1/images/posts/2026/12/modern.avif",
                    PostImageMetadataDto(width = 640, height = 480, thumbHash = null),
                )
            }
        val sampleMeta =
            PublicPostDetailMetaCacheDto(
                id = 703L,
                authorId = 1L,
                authorName = "작성자",
                title = "메타 제목",
                slug = "wave3-meta-slug",
                imageMetadata = sampleImageMetadata,
            )
        val sampleSnapshot =
            PublicPostDetailSnapshotCacheDto(
                id = 704L,
                authorId = 1L,
                authorName = "작성자",
                title = "스냅샷 제목",
                content = "본문",
                slug = "wave3-snapshot-slug",
                imageMetadata = sampleImageMetadata,
            )

        val keyMeta = "wave3-meta-${System.nanoTime()}"
        val keySnapshot = "wave3-snapshot-${System.nanoTime()}"
        val keyFeed = "wave3-feed-${System.nanoTime()}"
        val keyFeedCursor = "wave3-feed-cursor-${System.nanoTime()}"
        val keyBootstrap = "wave3-bootstrap-${System.nanoTime()}"
        val keyAdjacent = "wave3-adjacent-${System.nanoTime()}"
        val keyItems = "wave3-items-${System.nanoTime()}"
        val keySlugFound = "wave3-found-${System.nanoTime()}"
        val keySlugRedirect = "wave3-redirect-${System.nanoTime()}"
        val keySlugNotFound = "wave3-not-found-${System.nanoTime()}"

        metaCache.put(keyMeta, sampleMeta)
        snapshotCache.put(keySnapshot, sampleSnapshot)
        feedCache.put(keyFeed, PageDto(content = listOf(sampleFeed), pageable = PageableDto()))
        feedCursorCache.put(keyFeedCursor, CursorFeedPageDto(content = listOf(sampleFeed), pageSize = 10, hasNext = false))
        bootstrapCache.put(
            keyBootstrap,
            PublicPostsBootstrapDto(
                feed = CursorFeedPageDto(content = listOf(sampleFeed), pageSize = 10, hasNext = false),
                tags = listOf(TagCountDto("kotlin", 1)),
            ),
        )
        adjacentCache.put(keyAdjacent, AdjacentPostsDto(previousPost = sampleFeed, nextPost = null))
        itemsCache.put(keyItems, PageDto(content = listOf(samplePost), pageable = PageableDto()))
        slugResolveCache.put(
            keySlugFound,
            com.back.boundedContexts.post.dto.PostSlugResolveCacheDto
                .from(
                    com.back.boundedContexts.post.dto.PostSlugResolution
                        .Found(704L),
                ),
        )
        slugResolveCache.put(
            keySlugRedirect,
            com.back.boundedContexts.post.dto.PostSlugResolveCacheDto
                .from(
                    com.back.boundedContexts.post.dto.PostSlugResolution
                        .Redirect("대상-슬러그"),
                ),
        )
        slugResolveCache.put(
            keySlugNotFound,
            com.back.boundedContexts.post.dto.PostSlugResolveCacheDto
                .from(com.back.boundedContexts.post.dto.PostSlugResolution.NotFound),
        )

        try {
            redisConnectionFactory.connection.use { conn ->
                val stringCommands = conn.stringCommands()

                fun rewriteRawJson(
                    cacheName: String,
                    key: String,
                    transform: (String) -> String,
                ) {
                    val rawKey = "$cacheName::$key".toByteArray(StandardCharsets.UTF_8)
                    val existing =
                        requireNotNull(stringCommands.get(rawKey)) {
                            "Expected cached bytes for $cacheName::$key"
                        }
                    val json = String(existing, StandardCharsets.UTF_8)
                    assertThat(json).doesNotContain("\"authorUsername\"")
                    assertThat(json).doesNotContain("\"authorProfileImageDirectUrl\"")
                    val updated = transform(json)
                    stringCommands.set(rawKey, updated.toByteArray(StandardCharsets.UTF_8))
                }

                rewriteRawJson(PostQueryCacheNames.DETAIL_PUBLIC_META, keyMeta) { json ->
                    val endBrace = json.lastIndexOf('}')
                    json.substring(0, endBrace) + ",\"authorUsername\":\"작성자\",\"retiredLegacyField\":\"old-meta\"}"
                }
                rewriteRawJson(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT, keySnapshot) { json ->
                    val endBrace = json.lastIndexOf('}')
                    json.substring(0, endBrace) +
                        ",\"authorUsername\":\"작성자\",\"authorProfileImageDirectUrl\":\"https://legacy\",\"retiredLegacyField\":\"old-snapshot\"}"
                }
                rewriteRawJson(PostQueryCacheNames.FEED, keyFeed) { json ->
                    json.replace("\"authorName\":\"작성자\",", "\"authorName\":\"작성자\",\"authorUsername\":\"작성자\",")
                }
                rewriteRawJson(PostQueryCacheNames.FEED_CURSOR_FIRST, keyFeedCursor) { json ->
                    json.replace("\"authorName\":\"작성자\",", "\"authorName\":\"작성자\",\"authorUsername\":\"작성자\",")
                }
                rewriteRawJson(PostQueryCacheNames.BOOTSTRAP, keyBootstrap) { json ->
                    json.replace("\"authorName\":\"작성자\",", "\"authorName\":\"작성자\",\"authorUsername\":\"작성자\",")
                }
                rewriteRawJson(PostQueryCacheNames.ADJACENT_POSTS, keyAdjacent) { json ->
                    json.replace("\"authorName\":\"작성자\",", "\"authorName\":\"작성자\",\"authorUsername\":\"작성자\",")
                }
                rewriteRawJson(PostQueryCacheNames.ITEMS, keyItems) { json ->
                    json.replace("\"authorName\":\"작성자\",", "\"authorName\":\"작성자\",\"authorUsername\":\"작성자\",")
                }
            }

            val restoredMeta = metaCache.get(keyMeta, PublicPostDetailMetaCacheDto::class.java)
            val restoredSnapshot = snapshotCache.get(keySnapshot, PublicPostDetailSnapshotCacheDto::class.java)
            val restoredFeed = feedCache.get(keyFeed, PageDto::class.java)
            val restoredFeedCursor = feedCursorCache.get(keyFeedCursor, CursorFeedPageDto::class.java)
            val restoredBootstrap = bootstrapCache.get(keyBootstrap, PublicPostsBootstrapDto::class.java)
            val restoredAdjacent = adjacentCache.get(keyAdjacent, AdjacentPostsDto::class.java)
            val restoredItems = itemsCache.get(keyItems, PageDto::class.java)

            assertThat(restoredMeta).isNotNull
            assertThat(restoredMeta!!.id).isEqualTo(703L)
            assertThat(restoredMeta.slug).isEqualTo("wave3-meta-slug")
            assertThat(restoredMeta.imageMetadata).isEqualTo(sampleImageMetadata)

            assertThat(restoredSnapshot).isNotNull
            assertThat(restoredSnapshot!!.id).isEqualTo(704L)
            assertThat(restoredSnapshot.slug).isEqualTo("wave3-snapshot-slug")
            assertThat(restoredSnapshot.imageMetadata).isEqualTo(sampleImageMetadata)

            assertThat(restoredFeed).isNotNull
            val restoredFeedItem = restoredFeed!!.content.single() as FeedPostDto
            assertThat(restoredFeedItem.id).isEqualTo(701L)
            assertThat(restoredFeedItem.slug).isEqualTo("wave3-feed-slug")

            assertThat(restoredFeedCursor).isNotNull
            assertThat(restoredFeedCursor!!.content.single().slug).isEqualTo("wave3-feed-slug")

            assertThat(restoredBootstrap).isNotNull
            val restoredBootstrapFeedItem =
                restoredBootstrap!!
                    .feed
                    .content
                    .single()
            assertThat(restoredBootstrapFeedItem.slug).isEqualTo("wave3-feed-slug")

            assertThat(restoredAdjacent).isNotNull
            assertThat(restoredAdjacent!!.previousPost?.slug).isEqualTo("wave3-feed-slug")

            assertThat(restoredItems).isNotNull
            val restoredPostItem = restoredItems!!.content.single() as PostDto
            assertThat(restoredPostItem.id).isEqualTo(702L)
            assertThat(restoredPostItem.slug).isEqualTo("wave3-post-slug")

            assertThat(
                slugResolveCache
                    .get(keySlugFound, com.back.boundedContexts.post.dto.PostSlugResolveCacheDto::class.java)
                    ?.toResolution(),
            ).isEqualTo(
                com.back.boundedContexts.post.dto.PostSlugResolution
                    .Found(704L),
            )
            assertThat(
                slugResolveCache
                    .get(keySlugRedirect, com.back.boundedContexts.post.dto.PostSlugResolveCacheDto::class.java)
                    ?.toResolution(),
            ).isEqualTo(
                com.back.boundedContexts.post.dto.PostSlugResolution
                    .Redirect("대상-슬러그"),
            )
            assertThat(
                slugResolveCache
                    .get(keySlugNotFound, com.back.boundedContexts.post.dto.PostSlugResolveCacheDto::class.java)
                    ?.toResolution(),
            ).isEqualTo(com.back.boundedContexts.post.dto.PostSlugResolution.NotFound)
        } finally {
            metaCache.evict(keyMeta)
            snapshotCache.evict(keySnapshot)
            feedCache.evict(keyFeed)
            feedCursorCache.evict(keyFeedCursor)
            bootstrapCache.evict(keyBootstrap)
            adjacentCache.evict(keyAdjacent)
            itemsCache.evict(keyItems)
            slugResolveCache.evict(keySlugFound)
            slugResolveCache.evict(keySlugRedirect)
            slugResolveCache.evict(keySlugNotFound)
        }
    }

    private companion object {
        // 리터럴 대신 상수를 참조한다. RedisCacheManagerBuilder.allowRuntimeCacheCreation 기본값이 true라
        // (spring-data-redis 4.1.0 RedisCacheManager.java:448), 캐시 이름이 bump되면 리터럴로는
        // getCache가 default config로 새 캐시를 만들어 이 계약이 실제 read 경로에서 조용히 분리된다.
        // 검증 범위는 write 가시성뿐이다 — TTL이나 per-cache config는 여기서 확인하지 않는다.
        private const val CACHE_NAME = PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT

        // 비동기 쓰기는 단발 실행에서 우연히 통과할 수 있으므로 반복해 race 창을 넓힌다.
        private const val REPEATS = 50
    }
}
