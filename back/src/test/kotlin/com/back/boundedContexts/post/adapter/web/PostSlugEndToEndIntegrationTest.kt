package com.back.boundedContexts.post.adapter.web

import com.back.boundedContexts.member.application.service.ActorApplicationService
import com.back.boundedContexts.post.application.port.output.PostSlugHistoryRepositoryPort
import com.back.boundedContexts.post.application.service.PostApplicationService
import com.back.boundedContexts.post.application.service.PostQueryCacheNames
import com.back.boundedContexts.post.application.service.PostScheduledPublishExecutor
import com.back.boundedContexts.post.application.service.PostWriteSideEffectPayload
import com.back.boundedContexts.post.dto.AdmPostBulkActionType
import com.back.boundedContexts.post.dto.PostSlugResolution
import com.back.boundedContexts.post.dto.PostSlugResolveCacheDto
import com.back.boundedContexts.post.dto.PostTempDraftSaveRequest
import com.back.boundedContexts.post.event.PostModifiedEvent
import com.back.boundedContexts.post.model.PostSummaryMode
import com.back.global.exception.application.AppException
import com.back.global.exception.application.ErrorCode
import com.back.global.task.adapter.persistence.TaskRepository
import com.back.global.task.application.TaskPayloadEnvelope
import com.back.standard.extensions.getOrThrow
import com.back.support.BaseControllerIntegrationTest
import jakarta.persistence.EntityManager
import jakarta.servlet.http.Cookie
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.hamcrest.Matchers
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.cache.CacheManager
import org.springframework.http.HttpHeaders
import org.springframework.http.MediaType
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.security.test.context.support.WithUserDetails
import org.springframework.test.web.servlet.get
import org.springframework.test.web.servlet.post
import org.springframework.test.web.servlet.put
import org.springframework.transaction.annotation.Propagation
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.util.UriUtils
import java.net.URI
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.nio.file.Path
import java.text.Normalizer
import java.time.Instant
import java.time.temporal.ChronoUnit

@DisplayName("게시글 Slug 공개 조회·이력 리다이렉트·보안·캐시 무효화 통합 테스트")
class PostSlugEndToEndIntegrationTest : BaseControllerIntegrationTest() {
    @Autowired
    private lateinit var postApplicationService: PostApplicationService

    @Autowired
    private lateinit var actorApplicationService: ActorApplicationService

    @Autowired
    private lateinit var postScheduledPublishExecutor: PostScheduledPublishExecutor

    @Autowired
    private lateinit var cacheManager: CacheManager

    @Autowired
    private lateinit var jdbcTemplate: JdbcTemplate

    @Autowired
    private lateinit var postSlugHistoryRepository: PostSlugHistoryRepositoryPort

    @Autowired
    private lateinit var taskRepository: TaskRepository

    @Autowired
    private lateinit var objectMapper: tools.jackson.databind.ObjectMapper

    @Autowired
    private lateinit var entityManager: EntityManager

    @AfterEach
    fun clearSlugCaches() {
        listOf(
            PostQueryCacheNames.SLUG_RESOLVE,
            PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT,
            PostQueryCacheNames.DETAIL_PUBLIC_META,
            PostQueryCacheNames.DETAIL_PUBLIC_CONTENT,
            PostQueryCacheNames.DETAIL_PUBLIC_NEGATIVE,
            PostQueryCacheNames.FEED,
            PostQueryCacheNames.FEED_CURSOR_FIRST,
            PostQueryCacheNames.EXPLORE,
            PostQueryCacheNames.EXPLORE_CURSOR_FIRST,
            PostQueryCacheNames.BOOTSTRAP,
            PostQueryCacheNames.SITEMAP,
            PostQueryCacheNames.WIKILINK_CATALOG,
            PostQueryCacheNames.BACKLINKS,
            PostQueryCacheNames.SERIES,
            PostQueryCacheNames.SERIES_LIST,
            PostQueryCacheNames.ADJACENT_POSTS,
            PostQueryCacheNames.SEARCH,
            PostQueryCacheNames.ITEMS,
            PostQueryCacheNames.ADMIN_POSTS_FIRST_PAGE,
        ).forEach { cacheManager.getCache(it)?.clear() }
    }

    @Test
    @DisplayName("생성/조회/피드/사이트맵/위키링크/백링크/시리즈/인접글 DTO가 모두 slug를 포함하고 구 작성자 필드를 제거한다")
    fun `public endpoints expose slug across all post DTOs without retired author fields`() {
        val admin = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
        val first =
            postApplicationService.write(
                author = admin,
                title = "시리즈 첫 글 — Hello",
                content = "첫 번째 글 본문 #slugtag",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
                seriesName = "Slug Series",
                seriesOrder = 1,
            )
        val second =
            postApplicationService.write(
                author = admin,
                title = "시리즈 둘째 글",
                content = "관련 링크 [/posts/${first.id}](/posts/${first.id}) 본문 #slugtag",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
                seriesName = "Slug Series",
                seriesOrder = 2,
            )

        assertThat(first.slug).isEqualTo("시리즈-첫-글-hello")
        assertThat(second.slug).isEqualTo("시리즈-둘째-글")

        mvc.get(URI.create("/post/api/v1/posts/slug/${UriUtils.encodePathSegment(first.slug!!, StandardCharsets.UTF_8)}")).andExpect {
            status { isOk() }
            jsonPath("$.id") { value(first.id) }
            jsonPath("$.slug") { value(first.slug) }
            jsonPath("$.authorUsername") { doesNotExist() }
            jsonPath("$.authorProfileImageDirectUrl") { doesNotExist() }
        }
        mvc.get("/post/api/v1/posts/feed").andExpect {
            status { isOk() }
            jsonPath("$.content[?(@.id == ${first.id})].slug") { value(first.slug) }
            jsonPath("$.content[?(@.id == ${first.id})].authorUsername") { isEmpty() }
        }
        mvc.get("/post/api/v1/posts/sitemap").andExpect {
            status { isOk() }
            jsonPath("$.items[?(@.id == ${first.id})].slug") { value(first.slug) }
        }
        mvc.get("/post/api/v1/posts/wikilink-catalog").andExpect {
            status { isOk() }
            jsonPath("$.items[?(@.id == ${first.id})].slug") { value(first.slug) }
        }
        mvc.get("/post/api/v1/posts/${first.id}/backlinks").andExpect {
            status { isOk() }
            jsonPath("$.items[?(@.id == ${second.id})].slug") { value(second.slug) }
        }
        mvc.get("/post/api/v1/posts/${first.id}/series").andExpect {
            status { isOk() }
            jsonPath("$.items[?(@.id == ${second.id})].slug") { value(second.slug) }
        }
        mvc.get("/post/api/v1/posts/series").andExpect {
            status { isOk() }
            jsonPath("$.series[?(@.seriesName == 'Slug Series')].items[0].slug") { value(first.slug) }
        }
        mvc.get("/post/api/v1/posts/${first.id}/adjacent").andExpect {
            status { isOk() }
            jsonPath("$.nextPost.slug") { value(second.slug) }
        }
    }

    @Test
    @DisplayName("슬러그 변경 시 이전 슬러그는 301과 UTF-8 Location·X-Canonical-Post-Slug를 반환하고 원복 시 루프 이력을 삭제한다")
    fun `slug rename emits 301 redirect and reverting prevents redirect loops`() {
        val admin = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
        val post =
            postApplicationService.write(
                author = admin,
                title = "Initial Slug Title",
                content = "Body content for rename test",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
                slug = "v1-alpha",
            )

        // v1-alpha -> 한글-베타
        postApplicationService.modifyById(
            actor = admin,
            id = post.id,
            title = post.title,
            content = post.content,
            expectedVersion = post.version ?: 0L,
            updatePublishingMetadata = true,
            slug = "한글-베타",
        )
        assertThat(post.slug).isEqualTo("한글-베타")
        clearSlugCaches()

        val encodedKoreanTarget = UriUtils.encodePathSegment("한글-베타", StandardCharsets.UTF_8)
        mvc.get("/post/api/v1/posts/slug/v1-alpha").andExpect {
            status { isEqualTo(301) }
            header { string(HttpHeaders.LOCATION, "/post/api/v1/posts/slug/$encodedKoreanTarget") }
            header { string("X-Canonical-Post-Slug", encodedKoreanTarget) }
            header { string(HttpHeaders.CACHE_CONTROL, Matchers.containsString("public, max-age=15")) }
        }

        // 한글 NFD 요청도 NFC 정규화로 200 조회된다.
        val nfdSlug = Normalizer.normalize("한글-베타", Normalizer.Form.NFD)
        mvc.get(URI.create("/post/api/v1/posts/slug/${UriUtils.encodePathSegment(nfdSlug, StandardCharsets.UTF_8)}")).andExpect {
            status { isOk() }
            jsonPath("$.id") { value(post.id) }
            jsonPath("$.slug") { value("한글-베타") }
        }

        // 한글-베타 -> v1-alpha 원복: history의 v1-alpha 행은 삭제되고 한글-베타만 history에 남는다.
        postApplicationService.modifyById(
            actor = admin,
            id = post.id,
            title = post.title,
            content = post.content,
            expectedVersion = post.version ?: 0L,
            updatePublishingMetadata = true,
            slug = "v1-alpha",
        )
        assertThat(post.slug).isEqualTo("v1-alpha")
        clearSlugCaches()

        val historySlugs =
            jdbcTemplate.queryForList(
                "SELECT slug FROM post_slug_history WHERE post_id = ?",
                String::class.java,
                post.id,
            )
        assertThat(historySlugs).containsExactly("한글-베타")

        mvc.get("/post/api/v1/posts/slug/v1-alpha").andExpect {
            status { isOk() }
            jsonPath("$.id") { value(post.id) }
            jsonPath("$.slug") { value("v1-alpha") }
        }
        mvc.get(URI.create("/post/api/v1/posts/slug/$encodedKoreanTarget")).andExpect {
            status { isEqualTo(301) }
            header { string(HttpHeaders.LOCATION, "/post/api/v1/posts/slug/v1-alpha") }
            header { string("X-Canonical-Post-Slug", "v1-alpha") }
        }
    }

    @Test
    @DisplayName("동일 제목과 history 슬러그 충돌은 -2/-3 suffix로 자동 회피하고 잘못된 명시 슬러그는 400을 반환한다")
    @WithUserDetails("admin@test.com")
    fun `collisions across active posts and history append suffix and invalid explicit slug fails 400`() {
        val admin = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
        val p1 =
            postApplicationService.write(
                author = admin,
                title = "Collision Topic",
                content = "body 1",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
            )
        postApplicationService.modifyById(
            actor = admin,
            id = p1.id,
            title = "Collision Topic",
            content = "body 1",
            expectedVersion = p1.version ?: 0L,
            updatePublishingMetadata = true,
            slug = "collision-renamed",
        )
        // active slug "collision-renamed"와 history slug "collision-topic" 모두 충돌 대상으로 피해야 한다.
        val p2 =
            postApplicationService.write(
                author = admin,
                title = "Collision Topic",
                content = "body 2",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
            )
        assertThat(p2.slug).isEqualTo("collision-topic-2")

        val p3 =
            postApplicationService.write(
                author = admin,
                title = "Collision Topic",
                content = "body 3",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
            )
        assertThat(p3.slug).isEqualTo("collision-topic-3")

        // 4. 명시 수정 HTTP PUT과 임시초안 explicit slug 저장·반복 no-op도 정상 동작한다.
        val modifiedJson =
            """
            {
              "title": "Collision Topic Updated",
              "content": "body 3 updated",
              "published": true,
              "listed": true,
              "version": ${p3.version ?: 0L},
              "slug": "http-put-slug"
            }
            """.trimIndent()
        mvc
            .put("/post/api/v1/posts/${p3.id}") {
                contentType = MediaType.APPLICATION_JSON
                content = modifiedJson
            }.andExpect {
                status { isOk() }
                jsonPath("$.data.slug") { value("http-put-slug") }
            }

        val (tempPost, _) = postApplicationService.getOrCreateTemp(admin)
        val tempSavePayload =
            """
            {
              "title": "Temp Custom",
              "content": "Temp Content",
              "slug": "temp-explicit-slug"
            }
            """.trimIndent()
        mvc
            .put("/post/api/v1/posts/temp/${tempPost.id}") {
                contentType = MediaType.APPLICATION_JSON
                content = tempSavePayload
            }.andExpect {
                status { isOk() }
                jsonPath("$.data.slug") { value("temp-explicit-slug") }
            }
        // 같은 payload 반복 호출 시 no-op 분기 유지
        mvc
            .put("/post/api/v1/posts/temp/${tempPost.id}") {
                contentType = MediaType.APPLICATION_JSON
                content = tempSavePayload
            }.andExpect {
                status { isOk() }
                jsonPath("$.data.slug") { value("temp-explicit-slug") }
            }

        listOf("admin", "12345", "bad.md", "   ").forEach { badSlug ->
            mvc
                .post("/post/api/v1/posts") {
                    contentType = MediaType.APPLICATION_JSON
                    content =
                        """
                        {
                          "title": "Valid Title",
                          "content": "Valid Body",
                          "published": true,
                          "listed": true,
                          "summaryMode": "AUTO",
                          "slug": "$badSlug"
                        }
                        """.trimIndent()
                }.andExpect {
                    status { isBadRequest() }
                    jsonPath("$.resultCode") { value("400-1") }
                }
        }
    }

    @Test
    @DisplayName("비공개·예약·삭제·잘못된 형식 슬러그는 404를 반환하고 인증 요청 200/301은 private no-store로 격리된다")
    fun `private scheduled deleted posts return 404 and credentialed requests receive private no-store headers`() {
        val admin = actorApplicationService.findByEmail("admin@test.com").getOrThrow()

        // 1. 비공개 글(과거 이력 포함)은 현재/이력 슬러그 모두 404
        val privatePost =
            postApplicationService.write(
                author = admin,
                title = "Secret Draft",
                content = "secret body",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
                slug = "secret-v1",
            )
        postApplicationService.modifyById(
            actor = admin,
            id = privatePost.id,
            title = privatePost.title,
            content = privatePost.content,
            published = false,
            listed = false,
            expectedVersion = privatePost.version ?: 0L,
            updatePublishingMetadata = true,
            slug = "secret-v2",
        )
        clearSlugCaches()

        mvc.get("/post/api/v1/posts/slug/secret-v2").andExpect { status { isNotFound() } }
        mvc.get("/post/api/v1/posts/slug/secret-v1").andExpect { status { isNotFound() } }

        // 2. 예약 글도 공개 전 404이며 예약 발행 후 200으로 노출된다.
        val futureTime = Instant.now().plus(1, ChronoUnit.DAYS)
        val scheduledPost =
            postApplicationService.write(
                author = admin,
                title = "Scheduled Article",
                content = "scheduled body",
                published = false,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
                scheduledAt = futureTime,
                slug = "scheduled-future",
            )
        mvc.get("/post/api/v1/posts/slug/scheduled-future").andExpect { status { isNotFound() } }
        scheduledPost.scheduledAt = Instant.now().minusSeconds(10)
        postScheduledPublishExecutor.publishDuePost(scheduledPost.id, Instant.now())
        clearSlugCaches()
        mvc.get("/post/api/v1/posts/slug/scheduled-future").andExpect {
            status { isOk() }
            jsonPath("$.id") { value(scheduledPost.id) }
        }

        // 3. 잘못된 경로 형식 (숫자, 예약어, .md, 대문자)은 404
        listOf("1234", "admin", "bad.md", "UpperCase").forEach { invalidPathSlug ->
            mvc.get("/post/api/v1/posts/slug/$invalidPathSlug").andExpect { status { isNotFound() } }
        }

        // 4. 링크 공개(unlisted) 글은 200·301 조회 가능하며 인증 쿠키 포함 시 private no-store 격리된다.
        val unlisted =
            postApplicationService.write(
                author = admin,
                title = "Unlisted Slug",
                content = "unlisted body",
                published = true,
                listed = false,
                summaryMode = PostSummaryMode.AUTO,
                slug = "unlisted-v1",
            )
        postApplicationService.modifyById(
            actor = admin,
            id = unlisted.id,
            title = unlisted.title,
            content = unlisted.content,
            published = true,
            listed = false,
            expectedVersion = unlisted.version ?: 0L,
            updatePublishingMetadata = true,
            slug = "unlisted-v2",
        )
        clearSlugCaches()

        val first200 =
            mvc
                .get("/post/api/v1/posts/slug/unlisted-v2")
                .andExpect {
                    status { isOk() }
                    header { exists(HttpHeaders.ETAG) }
                }.andReturn()
        val etag = first200.response.getHeader(HttpHeaders.ETAG)!!
        mvc
            .get("/post/api/v1/posts/slug/unlisted-v2") {
                header(HttpHeaders.IF_NONE_MATCH, etag)
            }.andExpect {
                status { isNotModified() }
            }

        mvc
            .get("/post/api/v1/posts/slug/unlisted-v2") {
                header(HttpHeaders.AUTHORIZATION, "Bearer dummy-token")
            }.andExpect {
                status { isOk() }
                header { string(HttpHeaders.CACHE_CONTROL, Matchers.containsString("no-store")) }
                header { string(HttpHeaders.VARY, Matchers.containsString("Authorization")) }
            }

        mvc
            .get("/post/api/v1/posts/slug/unlisted-v1") {
                cookie(Cookie("accessToken", "dummy-cookie-token"))
            }.andExpect {
                status { isEqualTo(301) }
                header { string(HttpHeaders.LOCATION, "/post/api/v1/posts/slug/unlisted-v2") }
                header { string(HttpHeaders.CACHE_CONTROL, Matchers.containsString("no-store")) }
                header { string(HttpHeaders.VARY, Matchers.containsString("Cookie")) }
            }
    }

    @Test
    @DisplayName("휴지통 복원 시 active slug 충돌을 자동 해소하고 영구삭제 시 slug 이력을 제거한다")
    fun `soft delete restore deduplicates slug collision and hard delete purges slug history`() {
        val admin = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
        val post =
            postApplicationService.write(
                author = admin,
                title = "Trash Restore Slug",
                content = "trash body",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
                slug = "trash-v1",
            )
        postApplicationService.modifyById(
            actor = admin,
            id = post.id,
            title = post.title,
            content = post.content,
            expectedVersion = post.version ?: 0L,
            updatePublishingMetadata = true,
            slug = "trash-v2",
        )
        postApplicationService.deleteById(post.id, admin)
        clearSlugCaches()

        mvc.get("/post/api/v1/posts/slug/trash-v2").andExpect { status { isNotFound() } }
        mvc.get("/post/api/v1/posts/slug/trash-v1").andExpect { status { isNotFound() } }

        // 삭제된 동안 새 글이 trash-v2를 점유한다.
        val replacement =
            postApplicationService.write(
                author = admin,
                title = "Replacement",
                content = "replacement body",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
                slug = "trash-v2",
            )
        assertThat(replacement.slug).isEqualTo("trash-v2")

        // 복원 시 충돌을 피해 trash-v2-2로 복구되며 history는 유지된다.
        val restored = postApplicationService.restoreDeletedByIdForAdmin(post.id)
        assertThat(restored.slug).isEqualTo("trash-v2-2")

        // 영구삭제 시 history 테이블도 깨끗이 삭제된다.
        postApplicationService.deleteById(restored.id, admin)
        postApplicationService.bulkActionForAdmin(admin, listOf(restored.id), AdmPostBulkActionType.HARD_DELETE)
        val remainingHistory =
            jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM post_slug_history WHERE post_id = ?",
                Long::class.java,
                restored.id,
            )
        assertThat(remainingHistory).isZero()
    }

    @Test
    @DisplayName("임시초안 자동저장은 slug를 비워 두었다가 승격 시 제목으로 생성하고 명시 slug 지정도 검증한다")
    fun `temp draft defers auto slug until promotion while validating explicit temp draft slug`() {
        val admin = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
        val (tempPost, _) = postApplicationService.getOrCreateTemp(admin)
        assertThat(tempPost.slug).isNull()

        val savedNoSlug =
            postApplicationService.saveTempDraft(
                admin,
                tempPost.id,
                PostTempDraftSaveRequest(title = "Draft Scratch", content = "scratch body", slug = null),
            )
        assertThat(savedNoSlug.slug).isNull()

        assertThatThrownBy {
            postApplicationService.saveTempDraft(
                admin,
                tempPost.id,
                PostTempDraftSaveRequest(title = "Draft Scratch", content = "scratch body", slug = "admin"),
            )
        }.isInstanceOf(AppException::class.java)
            .hasFieldOrPropertyWithValue("errorCode", ErrorCode.BAD_REQUEST)

        val promoted =
            postApplicationService.modifyById(
                actor = admin,
                id = tempPost.id,
                title = "Promoted Real Title",
                content = "real body",
                published = true,
                listed = true,
                expectedVersion = savedNoSlug.version ?: 0L,
                updatePublishingMetadata = true,
                slug = null,
            )
        assertThat(promoted.slug).isEqualTo("promoted-real-title")

        val maxLenTitle = "a".repeat(160)
        val long1 =
            postApplicationService.write(
                author = admin,
                title = maxLenTitle,
                content = "long slug 1",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
            )
        val long2 =
            postApplicationService.write(
                author = admin,
                title = maxLenTitle,
                content = "long slug 2",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
            )
        val long3 =
            postApplicationService.write(
                author = admin,
                title = maxLenTitle,
                content = "long slug 3",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
            )
        assertThat(long1.slug).isEqualTo(maxLenTitle)
        assertThat(long2.slug).isEqualTo("${"a".repeat(158)}-2")
        assertThat(long3.slug).isEqualTo("${"a".repeat(158)}-3")
    }

    @Test
    @DisplayName("실제 커밋 후 SLUG_RESOLVE 경량 캐시는 변경·비공개 전환 시 즉시 무효화된다")
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    fun `committed slug rename and unpublish evict lightweight slug resolve cache after commit`() {
        val admin = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
        val slugCache = requireNotNull(cacheManager.getCache(PostQueryCacheNames.SLUG_RESOLVE))
        val created =
            postApplicationService.write(
                author = admin,
                title = "Commit Cache Slug",
                content = "commit cache body",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
                slug = "commit-slug-v1",
            )
        try {
            mvc.get("/post/api/v1/posts/slug/commit-slug-v1").andExpect {
                status { isOk() }
                jsonPath("$.id") { value(created.id) }
            }
            val cachedEntry = slugCache.get("commit-slug-v1", PostSlugResolveCacheDto::class.java)
            assertThat(cachedEntry).isNotNull
            assertThat(cachedEntry!!.kind).isEqualTo(PostSlugResolveCacheDto.KIND_FOUND)
            assertThat(cachedEntry.postId).isEqualTo(created.id)

            postApplicationService.modifyById(
                actor = admin,
                id = created.id,
                title = created.title,
                content = created.content,
                published = true,
                listed = true,
                expectedVersion = created.version ?: 0L,
                updatePublishingMetadata = true,
                slug = "commit-slug-v2",
            )
            assertThat(slugCache.get("commit-slug-v1")).isNull()

            mvc.get("/post/api/v1/posts/slug/commit-slug-v1").andExpect {
                status { isEqualTo(301) }
                header { string(HttpHeaders.LOCATION, "/post/api/v1/posts/slug/commit-slug-v2") }
            }

            val reloaded = postApplicationService.findById(created.id)!!
            postApplicationService.modifyById(
                actor = admin,
                id = reloaded.id,
                title = reloaded.title,
                content = reloaded.content,
                published = false,
                listed = false,
                expectedVersion = reloaded.version ?: 0L,
                updatePublishingMetadata = true,
            )
            assertThat(slugCache.get("commit-slug-v1")).isNull()
            assertThat(slugCache.get("commit-slug-v2")).isNull()

            mvc.get("/post/api/v1/posts/slug/commit-slug-v1").andExpect { status { isNotFound() } }
            mvc.get("/post/api/v1/posts/slug/commit-slug-v2").andExpect { status { isNotFound() } }
        } finally {
            runCatching {
                postApplicationService.deleteById(created.id, admin)
                postApplicationService.bulkActionForAdmin(
                    admin,
                    listOf(created.id),
                    AdmPostBulkActionType.HARD_DELETE,
                )
            }
            clearSlugCaches()
        }
    }

    @Test
    @DisplayName("동일 prefix 이력이 1005개 이상 있어도 exact base slug와 충돌 해결이 기아 없이 동작한다")
    fun `findConflictingSlugs avoids prefix starvation beyond 1000 rows and guards history inserts and invalid targets`() {
        val admin = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
        val hostPost =
            postApplicationService.write(
                author = admin,
                title = "Starvation Host",
                content = "host body",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
                slug = "starve-host-post",
            )

        jdbcTemplate.execute(
            """
            INSERT INTO post_slug_history (id, post_id, slug, created_at)
            SELECT nextval('post_slug_history_seq'), ${hostPost.id}, 'prefix-starve-a-' || lpad(gs::text, 4, '0'), CURRENT_TIMESTAMP
            FROM generate_series(1, 1005) AS gs
            ON CONFLICT (slug) DO NOTHING
            """.trimIndent(),
        )
        postSlugHistoryRepository.recordHistoryIfAbsent(hostPost.id, "prefix-starve")
        // 중복/다른 게시글 충돌 이력 삽입도 ON CONFLICT DO NOTHING으로 예외 없이 멱등 처리한다
        postSlugHistoryRepository.recordHistoryIfAbsent(hostPost.id, "prefix-starve")
        postSlugHistoryRepository.recordHistoryIfAbsent(hostPost.id + 99999L, "prefix-starve")

        val conflicts = postSlugHistoryRepository.findConflictingSlugs("prefix-starve", excludePostId = 0L)
        assertThat(conflicts).contains("prefix-starve")
        val createdAfterStarve =
            postApplicationService.write(
                author = admin,
                title = "prefix-starve",
                content = "resolved after 1005 rows",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
            )
        assertThat(createdAfterStarve.slug).isEqualTo("prefix-starve-2")

        postSlugHistoryRepository.recordHistoryIfAbsent(hostPost.id, "broken-target-alias")
        jdbcTemplate.update("UPDATE post SET slug = 'admin' WHERE id = ?", hostPost.id)
        assertThat(postSlugHistoryRepository.resolvePublicSlug("broken-target-alias"))
            .isEqualTo(PostSlugResolution.NotFound)
    }

    @Test
    @DisplayName("동일 제목과 최대 길이 슬러그 동시 작성은 트랜잭션 락과 재시도로 충돌 없이 고유 슬러그를 부여한다")
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    fun `concurrent writes with identical titles and max length slug resolve unique slugs cleanly`() {
        val admin = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
        val sharedTitle = "Conc " + "r".repeat(155)
        val baseExpected = sharedTitle.lowercase().replace(' ', '-')
        val threads = 4
        val executor =
            java.util.concurrent.Executors
                .newFixedThreadPool(threads)
        val ready = java.util.concurrent.CountDownLatch(threads)
        val start = java.util.concurrent.CountDownLatch(1)
        val createdIds = java.util.concurrent.CopyOnWriteArrayList<Long>()
        val createdSlugs = java.util.concurrent.CopyOnWriteArrayList<String>()

        try {
            val futures =
                (1..threads).map { idx ->
                    executor.submit<Unit> {
                        ready.countDown()
                        start.await()
                        val created =
                            postApplicationService.write(
                                author = admin,
                                title = sharedTitle,
                                content = "concurrent body $idx",
                                published = true,
                                listed = true,
                                summaryMode = PostSummaryMode.AUTO,
                            )
                        createdIds += created.id
                        createdSlugs += requireNotNull(created.slug)
                    }
                }
            ready.await()
            start.countDown()
            futures.forEach { it.get() }

            assertThat(createdSlugs).hasSize(threads)
            assertThat(createdSlugs.toSet()).hasSize(threads)
            assertThat(createdSlugs).contains(
                baseExpected,
                "${baseExpected.take(158)}-2",
                "${baseExpected.take(158)}-3",
                "${baseExpected.take(158)}-4",
            )
        } finally {
            executor.shutdownNow()
            runCatching {
                createdIds.forEach { id -> postApplicationService.deleteById(id, admin) }
                if (createdIds.isNotEmpty()) {
                    postApplicationService.bulkActionForAdmin(
                        admin,
                        createdIds.toList(),
                        AdmPostBulkActionType.HARD_DELETE,
                    )
                }
            }
            clearSlugCaches()
        }
    }

    @Test
    @DisplayName("공개 글 하드 삭제 시 PostDeletedEvent의 PostDto.slug가 유지되어 slug 경로도 revalidate된다")
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    fun `hard deleting published post retains slug on PostDeletedEvent for revalidation`() {
        val admin = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
        val slugValue = "hard-delete-slug-${System.nanoTime()}"
        val created =
            postApplicationService.write(
                author = admin,
                title = "Hard Delete Revalidate Slug",
                content = "hard delete body",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
                slug = slugValue,
            )

        try {
            postApplicationService.deleteById(created.id, admin)
            val previousTaskIds = taskRepository.findAll().map { it.id }.toSet()

            postApplicationService.bulkActionForAdmin(
                admin,
                listOf(created.id),
                AdmPostBulkActionType.HARD_DELETE,
            )

            val hardDeleteTasks =
                taskRepository
                    .findAll()
                    .filter { it.id !in previousTaskIds && it.aggregateId == created.id }
            assertThat(hardDeleteTasks).hasSize(1)
            val envelope = objectMapper.readValue(hardDeleteTasks.single().payload, TaskPayloadEnvelope::class.java)
            assertThat(envelope.payloadJson).contains(slugValue)
            assertThat(postSlugHistoryRepository.resolvePublicSlug(slugValue))
                .isEqualTo(PostSlugResolution.NotFound)
        } finally {
            runCatching {
                postApplicationService.bulkActionForAdmin(
                    admin,
                    listOf(created.id),
                    AdmPostBulkActionType.HARD_DELETE,
                )
            }
            clearSlugCaches()
        }
    }

    @Test
    @DisplayName("비공개 초안 슬러그 변경은 이력을 남기지 않고 공개 전환 후 변경분만 301 리다이렉트 이력을 기록한다")
    fun `unpublished draft slug renames skip history while published renames record 301 redirects`() {
        val admin = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
        val draft =
            postApplicationService.write(
                author = admin,
                title = "Unpublished Draft Slug",
                content = "draft body",
                published = false,
                listed = false,
                summaryMode = PostSummaryMode.AUTO,
                slug = "draft-only-v1",
            )

        // 1. 비공개 초안 상태에서 슬러그 변경 시 post_slug_history를 기록하지 않는다.
        postApplicationService.modifyById(
            actor = admin,
            id = draft.id,
            title = draft.title,
            content = draft.content,
            published = false,
            listed = false,
            expectedVersion = draft.version ?: 0L,
            updatePublishingMetadata = true,
            slug = "draft-only-v2",
        )
        assertThat(draft.slug).isEqualTo("draft-only-v2")
        assertThat(
            jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM post_slug_history WHERE post_id = ?",
                Long::class.java,
                draft.id,
            ),
        ).isZero()

        // 2. 비공개 초안을 공개 전환하면서 슬러그를 다시 바꿔도 이전 비공개 슬러그는 이력에 남지 않는다.
        postApplicationService.modifyById(
            actor = admin,
            id = draft.id,
            title = draft.title,
            content = draft.content,
            published = true,
            listed = true,
            expectedVersion = draft.version ?: 0L,
            updatePublishingMetadata = true,
            slug = "draft-only-v3",
        )
        assertThat(draft.slug).isEqualTo("draft-only-v3")
        assertThat(
            jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM post_slug_history WHERE post_id = ?",
                Long::class.java,
                draft.id,
            ),
        ).isZero()
        clearSlugCaches()

        mvc.get("/post/api/v1/posts/slug/draft-only-v1").andExpect { status { isNotFound() } }
        mvc.get("/post/api/v1/posts/slug/draft-only-v2").andExpect { status { isNotFound() } }
        mvc.get("/post/api/v1/posts/slug/draft-only-v3").andExpect {
            status { isOk() }
            jsonPath("$.id") { value(draft.id) }
            jsonPath("$.slug") { value("draft-only-v3") }
        }

        // 미공개 시절에만 썼던 슬러그는 다른 글이 충돌 없이 재사용할 수 있다.
        val reusable =
            postApplicationService.write(
                author = admin,
                title = "Reusable Draft Slug",
                content = "other body",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
                slug = "draft-only-v1",
            )
        assertThat(reusable.slug).isEqualTo("draft-only-v1")

        // 3. 이미 공개된 글을 수정할 때는 이전 공개 슬러그를 이력에 기록해 301 리다이렉트를 제공한다.
        postApplicationService.modifyById(
            actor = admin,
            id = draft.id,
            title = draft.title,
            content = draft.content,
            published = true,
            listed = true,
            expectedVersion = draft.version ?: 0L,
            updatePublishingMetadata = true,
            slug = "published-v4",
        )
        val recordedSlugs =
            jdbcTemplate.queryForList(
                "SELECT slug FROM post_slug_history WHERE post_id = ?",
                String::class.java,
                draft.id,
            )
        assertThat(recordedSlugs).containsExactly("draft-only-v3")
        clearSlugCaches()

        mvc.get("/post/api/v1/posts/slug/draft-only-v3").andExpect {
            status { isEqualTo(301) }
            header { string(HttpHeaders.LOCATION, "/post/api/v1/posts/slug/published-v4") }
            header { string("X-Canonical-Post-Slug", "published-v4") }
        }
        mvc.get("/post/api/v1/posts/slug/published-v4").andExpect {
            status { isOk() }
            jsonPath("$.id") { value(draft.id) }
            jsonPath("$.slug") { value("published-v4") }
        }

        // 4. 공개 글을 비공개로 내리면서 슬러그를 바꾼 뒤 다시 원래 슬러그로 되돌리면 기존 이력도 정리되고 비공개 슬러그는 이력에 남지 않는다.
        postApplicationService.modifyById(
            actor = admin,
            id = draft.id,
            title = draft.title,
            content = draft.content,
            published = false,
            listed = false,
            expectedVersion = draft.version ?: 0L,
            updatePublishingMetadata = true,
            slug = "hidden-v5",
        )
        assertThat(
            jdbcTemplate.queryForList(
                "SELECT slug FROM post_slug_history WHERE post_id = ? ORDER BY id ASC",
                String::class.java,
                draft.id,
            ),
        ).containsExactly("draft-only-v3", "published-v4")

        postApplicationService.modifyById(
            actor = admin,
            id = draft.id,
            title = draft.title,
            content = draft.content,
            published = false,
            listed = false,
            expectedVersion = draft.version ?: 0L,
            updatePublishingMetadata = true,
            slug = "published-v4",
        )
        assertThat(
            jdbcTemplate.queryForList(
                "SELECT slug FROM post_slug_history WHERE post_id = ? ORDER BY id ASC",
                String::class.java,
                draft.id,
            ),
        ).containsExactly("draft-only-v3")
    }

    @Test
    @DisplayName("연속 하이픈 포함 제목은 단일 하이픈 슬러그로 정규화되어 slug 엔드포인트에서 200으로 조회된다")
    fun `titles with spaced or consecutive hyphens normalize to single hyphen and resolve via slug endpoint`() {
        val admin = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
        val spacedHyphenPost =
            postApplicationService.write(
                author = admin,
                title = "Spring Boot - JPA Guide",
                content = "spaced hyphen body",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
            )
        val doubleHyphenPost =
            postApplicationService.write(
                author = admin,
                title = "a--b",
                content = "double hyphen body",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
            )

        assertThat(spacedHyphenPost.slug).isEqualTo("spring-boot-jpa-guide")
        assertThat(doubleHyphenPost.slug).isEqualTo("a-b")
        clearSlugCaches()

        mvc.get("/post/api/v1/posts/slug/spring-boot-jpa-guide").andExpect {
            status { isOk() }
            jsonPath("$.id") { value(spacedHyphenPost.id) }
            jsonPath("$.slug") { value("spring-boot-jpa-guide") }
        }
        mvc.get("/post/api/v1/posts/slug/a-b").andExpect {
            status { isOk() }
            jsonPath("$.id") { value(doubleHyphenPost.id) }
            jsonPath("$.slug") { value("a-b") }
        }
        mvc.get("/post/api/v1/posts/slug/spring-boot---jpa-guide").andExpect {
            status { isNotFound() }
        }
        mvc.get("/post/api/v1/posts/slug/a--b").andExpect {
            status { isNotFound() }
        }
    }

    @Test
    @DisplayName("V20261202_04 백필 SQL로 생성된 연속·공백 하이픈 제목 행이 slug HTTP 엔드포인트에서 200으로 조회된다")
    fun `flyway v4 backfill sql normalizes consecutive hyphens and resolves via http slug endpoint`() {
        val admin = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
        val spaced =
            postApplicationService.write(
                author = admin,
                title = "Spring Boot - JPA Guide",
                content = "backfill spaced hyphen body",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
                slug = "temp-before-backfill-1",
            )
        val doubleHyphen =
            postApplicationService.write(
                author = admin,
                title = "a--b",
                content = "backfill double hyphen body",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
                slug = "temp-before-backfill-2",
            )
        val collided =
            postApplicationService.write(
                author = admin,
                title = "Spring  Boot--JPA   Guide",
                content = "backfill collision body",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
                slug = "temp-before-backfill-3",
            )
        val trimmed =
            postApplicationService.write(
                author = admin,
                title = "---Leading--Trailing---",
                content = "backfill trimmed hyphen body",
                published = true,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
                slug = "temp-before-backfill-4",
            )
        entityManager.flush()
        jdbcTemplate.update(
            "UPDATE post SET slug = NULL WHERE id IN (?, ?, ?, ?)",
            spaced.id,
            doubleHyphen.id,
            collided.id,
            trimmed.id,
        )
        entityManager.clear()

        val v4File = "V20261202_04__add_post_slug_and_history.sql"
        val prodSql = Files.readString(Path.of("src/main/resources/db/migration/$v4File"))
        val testSql = Files.readString(Path.of("src/main/resources/db/migration-test/$v4File"))
        assertThat(prodSql).isEqualTo(testSql)
        val doBlockStart = prodSql.indexOf("DO $$")
        assertThat(doBlockStart).isNotNegative()
        jdbcTemplate.execute(prodSql.substring(doBlockStart))
        entityManager.clear()
        clearSlugCaches()

        mvc.get("/post/api/v1/posts/slug/spring-boot-jpa-guide").andExpect {
            status { isOk() }
            jsonPath("$.id") { value(spaced.id) }
            jsonPath("$.slug") { value("spring-boot-jpa-guide") }
        }
        mvc.get("/post/api/v1/posts/slug/a-b").andExpect {
            status { isOk() }
            jsonPath("$.id") { value(doubleHyphen.id) }
            jsonPath("$.slug") { value("a-b") }
        }
        mvc.get("/post/api/v1/posts/slug/spring-boot-jpa-guide-2").andExpect {
            status { isOk() }
            jsonPath("$.id") { value(collided.id) }
            jsonPath("$.slug") { value("spring-boot-jpa-guide-2") }
        }
        mvc.get("/post/api/v1/posts/slug/leading-trailing").andExpect {
            status { isOk() }
            jsonPath("$.id") { value(trimmed.id) }
            jsonPath("$.slug") { value("leading-trailing") }
        }
        mvc.get("/post/api/v1/posts/slug/spring-boot---jpa-guide").andExpect {
            status { isNotFound() }
        }
        mvc.get("/post/api/v1/posts/slug/a--b").andExpect {
            status { isNotFound() }
        }
    }

    @Test
    @DisplayName("HTTP PUT 미공개 초안·예약 글 슬러그 변경은 이력과 이벤트 슬러그를 남기지 않는다")
    @WithUserDetails("admin@test.com")
    fun `http put unpublished draft and scheduled pre-publish slug renames omit history and event slug`() {
        val admin = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
        val draft =
            postApplicationService.write(
                author = admin,
                title = "HTTP Draft Slug",
                content = "http draft body",
                published = false,
                listed = false,
                summaryMode = PostSummaryMode.AUTO,
                slug = "http-draft-v1",
            )
        val beforeTaskIds = taskRepository.findAll().map { it.id }.toSet()

        // published를 생략(null)한 HTTP PUT 초안 수정에서도 이력과 이벤트 슬러그가 남지 않는다.
        mvc
            .put("/post/api/v1/posts/${draft.id}") {
                contentType = MediaType.APPLICATION_JSON
                content =
                    """
                    {
                      "title": "HTTP Draft Slug Updated",
                      "content": "http draft body updated",
                      "version": ${draft.version ?: 0L},
                      "slug": "http-draft-v2"
                    }
                    """.trimIndent()
            }.andExpect {
                status { isOk() }
                jsonPath("$.data.published") { value(false) }
                jsonPath("$.data.slug") { value("http-draft-v2") }
            }

        assertThat(
            jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM post_slug_history WHERE post_id = ?",
                Long::class.java,
                draft.id,
            ),
        ).isZero()

        val draftTasks =
            taskRepository.findAll().filter { it.id !in beforeTaskIds && it.aggregateId == draft.id }
        assertThat(draftTasks).hasSize(1)
        val envelope = objectMapper.readValue(draftTasks.single().payload, TaskPayloadEnvelope::class.java)
        val sideEffect = objectMapper.readValue(envelope.payloadJson, PostWriteSideEffectPayload::class.java)
        val modifiedEvent = objectMapper.readValue(sideEffect.domainEventJson!!, PostModifiedEvent::class.java)
        assertThat(modifiedEvent.wasPublic).isFalse()
        assertThat(modifiedEvent.previousSlug).isNull()
        assertThat(modifiedEvent.getPostDtoForJson().slug).isNull()

        // 예약 발행 전 초안 슬러그 변경 후 예약 발행이 실행되어도 이전 초안 슬러그는 301 이력이 되지 않는다.
        val scheduled =
            postApplicationService.write(
                author = admin,
                title = "Scheduled Rename Draft",
                content = "scheduled rename body",
                published = false,
                listed = true,
                summaryMode = PostSummaryMode.AUTO,
                scheduledAt = Instant.now().plus(1, ChronoUnit.DAYS),
                slug = "sched-only-v1",
            )
        mvc
            .put("/post/api/v1/posts/${scheduled.id}") {
                contentType = MediaType.APPLICATION_JSON
                content =
                    """
                    {
                      "title": "Scheduled Rename Draft",
                      "content": "scheduled rename body updated",
                      "published": false,
                      "listed": true,
                      "version": ${scheduled.version ?: 0L},
                      "scheduledAt": "${Instant.now().plus(1, ChronoUnit.DAYS)}",
                      "slug": "sched-only-v2"
                    }
                    """.trimIndent()
            }.andExpect {
                status { isOk() }
                jsonPath("$.data.slug") { value("sched-only-v2") }
            }
        scheduled.scheduledAt = Instant.now().minusSeconds(10)
        entityManager.flush()
        postScheduledPublishExecutor.publishDuePost(scheduled.id, Instant.now())
        clearSlugCaches()

        assertThat(
            jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM post_slug_history WHERE post_id = ?",
                Long::class.java,
                scheduled.id,
            ),
        ).isZero()
        mvc.get("/post/api/v1/posts/slug/sched-only-v1").andExpect { status { isNotFound() } }
        mvc.get("/post/api/v1/posts/slug/sched-only-v2").andExpect {
            status { isOk() }
            jsonPath("$.id") { value(scheduled.id) }
            jsonPath("$.slug") { value("sched-only-v2") }
        }
    }
}
