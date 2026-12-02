package com.back.boundedContexts.post.adapter.web

import com.back.boundedContexts.member.application.service.ActorApplicationService
import com.back.boundedContexts.post.adapter.persistence.PostDeletedQueryRepository
import com.back.boundedContexts.post.adapter.persistence.PostRepository
import com.back.boundedContexts.post.application.service.PostApplicationService
import com.back.boundedContexts.post.application.service.PostQueryCacheNames
import com.back.boundedContexts.post.application.support.PostCacheTags
import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.model.PostSummaryMode
import com.back.standard.extensions.getOrThrow
import com.back.support.BaseControllerIntegrationTest
import com.jayway.jsonpath.JsonPath
import jakarta.persistence.EntityManager
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.cache.CacheManager
import org.springframework.http.HttpHeaders
import org.springframework.test.web.servlet.get
import java.time.Instant

@DisplayName("Track C-2 공개 시리즈·상세 메트릭·Sitemap 커서·백링크 확장·PGroonga 검색 통합 테스트")
class TrackC2SearchSeriesSitemapBacklinkIntegrationTest : BaseControllerIntegrationTest() {
    @Autowired
    private lateinit var postFacade: PostApplicationService

    @Autowired
    private lateinit var actorApplicationService: ActorApplicationService

    @Autowired
    private lateinit var postRepository: PostRepository

    @Autowired
    private lateinit var postDeletedQueryRepository: PostDeletedQueryRepository

    @Autowired
    private lateinit var entityManager: EntityManager

    @Autowired
    private lateinit var cacheManager: CacheManager

    @BeforeEach
    fun clearReadCaches() {
        listOf(
            PostQueryCacheNames.SERIES_LIST,
            PostQueryCacheNames.SITEMAP,
            PostQueryCacheNames.SEARCH,
            PostQueryCacheNames.SEARCH_FACETS,
            PostQueryCacheNames.BACKLINKS,
            PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT,
            PostQueryCacheNames.DETAIL_PUBLIC_META,
            PostQueryCacheNames.DETAIL_PUBLIC_CONTENT,
            PostQueryCacheNames.TAGS,
        ).forEach { cacheName ->
            cacheManager.getCache(cacheName)?.clear()
        }
    }

    @Test
    @DisplayName("공개 시리즈 목록 API는 비공개·언리스티드 글을 제외해 정렬하고 304 ETag를 지원하며 상세 DTO에 tags·category·wordCount·readingMinutes를 포함한다")
    fun `series archive api excludes non-public posts supports etag 304 and enriches post detail metrics`() {
        val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
        val suffix = System.nanoTime().toString()
        val seriesOlder = "TrackC2-Beta-$suffix"
        val seriesNewer = "TrackC2-Alpha-$suffix"

        val betaFirst =
            postFacade.write(
                author = actor,
                title = "베타 시리즈 1편 $suffix",
                content =
                    """
                    ---
                    tags: [Observability, Grafana]
                    category: [Infra]
                    ---

                    단어 다섯 개 본문 테스트
                    """.trimIndent(),
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
                seriesName = seriesOlder,
                seriesOrder = 1,
            )

        val alphaSecond =
            postFacade.write(
                author = actor,
                title = "알파 시리즈 2편 $suffix",
                content =
                    """
                    ---
                    tags: [Kotlin, Spring]
                    category: [Architecture, Backend]
                    ---

                    ${"가".repeat(500)} 추가단어
                    """.trimIndent(),
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
                seriesName = seriesNewer,
                seriesOrder = 2,
            )
        val alphaFirst =
            postFacade.write(
                author = actor,
                title = "알파 시리즈 1편 $suffix",
                content =
                    """
                    tags: [Kotlin, Cache]
                    category: [Backend]

                    첫 번째 시리즈 본문 네 단어
                    """.trimIndent(),
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
                seriesName = seriesNewer,
                seriesOrder = 1,
            )
        // 비공개·언리스티드 글은 공개 시리즈 집계에서 제외되어야 한다.
        val alphaPrivate =
            postFacade.write(
                author = actor,
                title = "알파 시리즈 비공개 $suffix",
                content = "비공개 초안",
                published = false,
                listed = false,
                summaryMode = PostSummaryMode.AUTO,
                seriesName = seriesNewer,
                seriesOrder = 3,
            )
        val alphaUnlisted =
            postFacade.write(
                author = actor,
                title = "알파 시리즈 언리스티드 $suffix",
                content = "언리스티드 글",
                published = true,
                listed = false,
                summaryMode = PostSummaryMode.AUTO,
                seriesName = seriesNewer,
                seriesOrder = 4,
            )

        entityManager.flush()
        entityManager.clear()

        // 수정 시각으로 최신 시리즈가 먼저 정렬되도록 조정한다.
        val olderTime = Instant.parse("2026-11-01T00:00:00Z")
        val newerTime = Instant.parse("2026-12-01T00:00:00Z")
        entityManager
            .createNativeQuery("UPDATE post SET modified_at = :ts WHERE id = :id")
            .setParameter("ts", olderTime)
            .setParameter("id", betaFirst.id)
            .executeUpdate()
        entityManager
            .createNativeQuery("UPDATE post SET modified_at = :ts WHERE id IN (:ids)")
            .setParameter("ts", newerTime)
            .setParameter("ids", listOf(alphaFirst.id, alphaSecond.id))
            .executeUpdate()
        entityManager.flush()
        entityManager.clear()

        val seriesResult =
            mvc
                .get("/post/api/v1/posts/series")
                .andExpect {
                    status { isOk() }
                    header { exists(HttpHeaders.ETAG) }
                    header { exists("Surrogate-Key") }
                    jsonPath("$.totalSeriesCount") { value(org.hamcrest.Matchers.greaterThanOrEqualTo(2)) }
                    jsonPath("$.totalPostCount") { value(org.hamcrest.Matchers.greaterThanOrEqualTo(3)) }
                }.andReturn()

        val surrogateHeader = seriesResult.response.getHeader("Surrogate-Key").orEmpty()
        assertThat(surrogateHeader).contains(PostCacheTags.LIST, PostCacheTags.SERIES)
        val etag = seriesResult.response.getHeader(HttpHeaders.ETAG)!!
        assertThat(etag).startsWith("W/\"")

        mvc
            .get("/post/api/v1/posts/series") {
                header(HttpHeaders.IF_NONE_MATCH, etag)
            }.andExpect {
                status { isNotModified() }
            }

        val parsed = JsonPath.parse(seriesResult.response.contentAsString)
        val seriesNames: List<String> = parsed.read("$.series[*].seriesName")
        val newerIndex = seriesNames.indexOf(seriesNewer)
        val olderIndex = seriesNames.indexOf(seriesOlder)
        assertThat(newerIndex).isGreaterThanOrEqualTo(0)
        assertThat(olderIndex).isGreaterThan(newerIndex)

        val alphaItemIds: List<Int> = parsed.read("$.series[?(@.seriesName == '$seriesNewer')].items[*].id")
        assertThat(alphaItemIds).containsExactly(alphaFirst.id.toInt(), alphaSecond.id.toInt())
        assertThat(alphaItemIds).doesNotContain(alphaPrivate.id.toInt(), alphaUnlisted.id.toInt())

        // PostWithContentDto 상세 응답이 tags·category·wordCount·readingMinutes를 내려준다.
        mvc
            .get("/post/api/v1/posts/${alphaSecond.id}")
            .andExpect {
                status { isOk() }
                jsonPath("$.tags[0]") { value("Kotlin") }
                jsonPath("$.tags[1]") { value("Spring") }
                jsonPath("$.category[0]") { value("Architecture") }
                jsonPath("$.category[1]") { value("Backend") }
                jsonPath("$.wordCount") { value(2) }
                jsonPath("$.readingMinutes") { value(2) }
            }
    }

    @Test
    @DisplayName("/sitemap 커서 페이지네이션은 전체 공개 글을 중복 없이 순회하고 변조 커서를 400으로 거부한다")
    fun `sitemap cursor pagination traverses all public posts without duplicates and rejects tampered cursor`() {
        val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
        val suffix = System.nanoTime().toString()
        val createdPublicIds =
            (1..5).map { idx ->
                postFacade
                    .write(
                        author = actor,
                        title = "사이트맵 공개 글 $idx $suffix",
                        content = "사이트맵 본문 $idx",
                        published = true,
                        listed = true,
                        summaryMode = PostSummaryMode.AUTO,
                    ).id
            }
        val privatePost =
            postFacade.write(
                author = actor,
                title = "사이트맵 비공개 $suffix",
                content = "비공개",
                published = false,
                listed = false,
                summaryMode = PostSummaryMode.AUTO,
            )
        val unlistedPost =
            postFacade.write(
                author = actor,
                title = "사이트맵 언리스티드 $suffix",
                content = "언리스티드",
                published = true,
                listed = false,
                summaryMode = PostSummaryMode.AUTO,
            )
        entityManager.flush()
        entityManager.clear()

        val collectedIds = mutableListOf<Long>()
        var cursor: String? = null
        var pageCount = 0
        do {
            val activeCursor = cursor
            val res =
                mvc
                    .get("/post/api/v1/posts/sitemap") {
                        param("limit", "2")
                        if (activeCursor != null) {
                            param("cursor", activeCursor)
                        }
                    }.andExpect {
                        status { isOk() }
                    }.andReturn()
            val body = res.response.contentAsString
            val parsed = JsonPath.parse(body)
            val ids: List<Number> = parsed.read("$.items[*].id")
            val hasNext: Boolean = parsed.read("$.hasNext")
            val nextCursor: String? = parsed.read("$.nextCursor")
            if (pageCount == 0) {
                assertThat(ids).hasSize(2)
                assertThat(hasNext).isTrue()
                assertThat(nextCursor).startsWith("sm:")
            }
            collectedIds.addAll(ids.map { it.toLong() })
            cursor = nextCursor
            pageCount++
            assertThat(pageCount).isLessThanOrEqualTo(50)
        } while (cursor != null)

        assertThat(collectedIds).doesNotHaveDuplicates()
        assertThat(collectedIds).containsAll(createdPublicIds)
        assertThat(collectedIds).doesNotContain(privatePost.id, unlistedPost.id)

        mvc
            .get("/post/api/v1/posts/sitemap") {
                param("limit", "2")
                param("cursor", "sm:tampered-invalid-cursor")
            }.andExpect {
                status { isBadRequest() }
            }
    }

    @Test
    @DisplayName("백링크 조회는 128 KiB 이후 본문 링크와 200건 초과 후보 뒤의 오래된 백링크를 누락 없이 탐지한다")
    fun `backlinks lookup discovers links beyond 128 KiB and past 200 decoy candidates`() {
        val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
        val suffix = System.nanoTime().toString()
        val target =
            postFacade.write(
                author = actor,
                title = "BacklinkTarget$suffix",
                content = "대상 글 본문",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
            )

        // 가장 먼저(작은 id) 오래된 실제 백링크 글을 만든다.
        val olderBacklink =
            postRepository.save(
                Post(
                    author = actor,
                    title = "오래된 백링크 글 $suffix",
                    content = "이전 글이 [[BacklinkTarget$suffix]] 를 참조한다.",
                    published = true,
                    listed = true,
                ),
            )

        // 대상 제목 토큰 + wikilink 괄호를 포함하지만 실제 링크가 아닌 205건의 가짜 후보를 뒤에 쌓는다.
        val decoyPosts =
            (1..205).map { idx ->
                Post(
                    author = actor,
                    title = "디코이 후보 $idx $suffix",
                    content = "[[unrelated-other]] BacklinkTarget$suffix decoy note $idx",
                    published = true,
                    listed = true,
                )
            }
        postRepository.saveAll(decoyPosts)

        // 128 KiB(131,072자)를 훌쩍 넘긴 180,000자 뒤에 대상 글 경로 링크를 둔다.
        val deepOffsetLinkPost =
            postRepository.save(
                Post(
                    author = actor,
                    title = "대용량 뒤쪽 백링크 글 $suffix",
                    content = "a".repeat(180_000) + "\n참고 링크: [[BacklinkTarget$suffix]]",
                    published = true,
                    listed = true,
                ),
            )
        entityManager.flush()
        entityManager.clear()

        val result =
            mvc
                .get("/post/api/v1/posts/${target.id}/backlinks")
                .andExpect {
                    status { isOk() }
                }.andReturn()

        val itemIds = JsonPath.read<List<Number>>(result.response.contentAsString, "$.items[*].id").map { it.toLong() }
        assertThat(itemIds).contains(deepOffsetLinkPost.id, olderBacklink.id)
    }

    @Test
    @DisplayName("PGroonga 검색은 다중 토큰 AND 우선 랭킹·하이라이트 스니펫 XSS 이스케이프·태그/시리즈 패싯 필터·악의적 쿼리 방어를 제공한다")
    fun `pgroonga search supports and priority highlighting facet filtering and fail-closed inputs`() {
        val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
        val suffix = System.nanoTime().toString()
        val tokA = "alpha$suffix"
        val tokB = "beta$suffix"
        val seriesKey = "FacetSeries-$suffix"
        val tagKey = "facettag$suffix"

        val bothAndDense =
            postFacade.write(
                author = actor,
                title = "매치 결과",
                content =
                    """
                    ---
                    tags: [$tagKey]
                    ---

                    $tokA $tokB 그리고 <script>alert(1)</script> 와 <img src=x onerror=alert(1)> 본문에서 $tokA 와 $tokB 가 여러 번 등장한다.
                    """.trimIndent(),
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
                seriesName = seriesKey,
                seriesOrder = 1,
            )
        val onlySingleTok =
            postFacade.write(
                author = actor,
                title = "$tokA 단독 매칭",
                content = "이 글은 $tokA 토큰 하나만 포함한다.",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
                seriesName = "OtherSeries-$suffix",
                seriesOrder = 1,
            )
        val otherSeriesBoth =
            postFacade.write(
                author = actor,
                title = "$tokA $tokB 다른 시리즈",
                content = "$tokA $tokB 내용",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
                seriesName = "OtherSeries-$suffix",
                seriesOrder = 2,
            )
        entityManager.flush()
        entityManager.clear()

        // 1) 다중 토큰 AND 우선 정렬 + RELEVANCE 정렬 + 하이라이트 스니펫 XSS 이스케이프
        val searchRes =
            mvc
                .get("/post/api/v1/posts/search") {
                    param("kw", "$tokA $tokB")
                    param("sort", "RELEVANCE")
                    param("page", "1")
                    param("pageSize", "10")
                }.andExpect {
                    status { isOk() }
                }.andReturn()

        val searchBody = searchRes.response.contentAsString
        val ids = JsonPath.read<List<Number>>(searchBody, "$.content[*].id").map { it.toLong() }
        // AND 매칭(bothAndDense, otherSeriesBoth)이 단일 토큰 OR 매칭(onlySingleTok)보다 항상 앞에 와야 한다.
        assertThat(ids).containsExactlyInAnyOrder(bothAndDense.id, otherSeriesBoth.id, onlySingleTok.id)
        assertThat(ids.last()).isEqualTo(onlySingleTok.id)

        val snippets: List<String?> = JsonPath.read(searchBody, "$.content[?(@.id == ${bothAndDense.id})].highlightSnippet")
        val highlight = snippets.firstOrNull().orEmpty()
        assertThat(highlight).contains("<mark>")
        assertThat(highlight).doesNotContain("<script>", "<img")
        assertThat(highlight).contains("&lt;script&gt;alert(1)&lt;/script&gt;")
        assertThat(highlight).contains("&lt;img src=x onerror=alert(1)&gt;")

        // 2) 태그 + 시리즈 패싯 필터
        mvc
            .get("/post/api/v1/posts/search") {
                param("kw", "$tokA $tokB")
                param("tag", tagKey)
                param("series", seriesKey)
            }.andExpect {
                status { isOk() }
                jsonPath("$.content.length()") { value(1) }
                jsonPath("$.content[0].id") { value(bothAndDense.id) }
            }

        // 3) 패싯 집계 엔드포인트 (/search/facets)
        mvc
            .get("/post/api/v1/posts/search/facets") {
                param("kw", "$tokA $tokB")
            }.andExpect {
                status { isOk() }
                jsonPath("$.totalPosts") { value(3) }
                jsonPath("$.tags[0].tag") { value(tagKey) }
                jsonPath("$.tags[0].count") { value(1) }
                jsonPath("$.series.length()") { value(2) }
            }

        // 4) 악의적·비문법적 입력도 SQL 오류 없이 안전하게 빈 결과를 반환(Fail-Closed)
        listOf("\"\"\"(((***)))", "' OR 1=1 --", "\u0000\u0001", "x".repeat(320)).forEach { hostile ->
            mvc
                .get("/post/api/v1/posts/search") {
                    param("kw", hostile)
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.content.length()") { value(0) }
                }
        }

        // 5) 빈 kw 시리즈 검색·기본/필터/0건 패싯 ETag 및 304 조건부 요청·LIKES_COUNT 정렬·빈 삭제 스냅샷 조회 검증
        val seriesOnlyRes =
            mvc
                .get("/post/api/v1/posts/search") {
                    param("series", seriesKey)
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.content.length()") { value(1) }
                    jsonPath("$.content[0].id") { value(bothAndDense.id) }
                }.andReturn()
        val seriesEtag = seriesOnlyRes.response.getHeader(HttpHeaders.ETAG)!!
        assertThat(seriesEtag).isNotBlank()
        mvc
            .get("/post/api/v1/posts/search") {
                param("series", seriesKey)
                header(HttpHeaders.IF_NONE_MATCH, seriesEtag)
            }.andExpect {
                status { isNotModified() }
            }

        val defaultFacetsRes =
            mvc
                .get("/post/api/v1/posts/search/facets")
                .andExpect {
                    status { isOk() }
                }.andReturn()
        val facetsEtag = defaultFacetsRes.response.getHeader(HttpHeaders.ETAG)!!
        assertThat(facetsEtag).isNotBlank()
        mvc
            .get("/post/api/v1/posts/search/facets") {
                header(HttpHeaders.IF_NONE_MATCH, facetsEtag)
            }.andExpect {
                status { isNotModified() }
            }

        mvc
            .get("/post/api/v1/posts/search/facets") {
                param("tag", tagKey)
                param("series", seriesKey)
            }.andExpect {
                status { isOk() }
                jsonPath("$.totalPosts") { value(1) }
            }

        mvc
            .get("/post/api/v1/posts/search/facets") {
                param("tag", "nonexistent_tag_xyz_$suffix")
            }.andExpect {
                status { isOk() }
                jsonPath("$.totalPosts") { value(0) }
                jsonPath("$.tags.length()") { value(0) }
                jsonPath("$.series.length()") { value(0) }
            }

        mvc
            .get("/post/api/v1/posts/search") {
                param("kw", tokA)
                param("sort", "LIKES_COUNT")
            }.andExpect {
                status { isOk() }
                jsonPath("$.content.length()") { value(3) }
            }

        assertThat(postDeletedQueryRepository.findDeletedSnapshotsByIds(emptyList())).isEmpty()
    }
}
