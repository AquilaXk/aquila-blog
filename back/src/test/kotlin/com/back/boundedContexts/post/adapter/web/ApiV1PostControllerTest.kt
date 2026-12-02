package com.back.boundedContexts.post.adapter.web

import com.back.boundedContexts.member.application.service.ActorApplicationService
import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.post.adapter.web.PostPublicReadCachePolicies
import com.back.boundedContexts.post.application.service.PostApplicationService
import com.back.boundedContexts.post.application.service.PostHitDedupService
import com.back.boundedContexts.post.application.service.PostLikeReconciliationService
import com.back.boundedContexts.post.application.service.PostQueryCacheNames
import com.back.boundedContexts.post.application.support.PostCacheTags
import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.dto.PublicPostDetailSnapshotCacheDto
import com.back.boundedContexts.post.model.PostSummaryMode
import com.back.global.security.application.ContentHtmlTrustState
import com.back.global.security.application.HtmlContentSanitizer
import com.back.global.security.config.AuthCookieNames
import com.back.standard.dto.post.type1.PostSearchSortType1
import com.back.standard.extensions.getOrThrow
import com.back.support.BaseControllerIntegrationTest
import com.back.support.RedisTestSupport
import com.jayway.jsonpath.JsonPath
import jakarta.persistence.EntityManager
import jakarta.servlet.http.Cookie
import org.assertj.core.api.Assertions.assertThat
import org.hamcrest.Matchers
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Nested
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.cache.CacheManager
import org.springframework.data.redis.core.StringRedisTemplate
import org.springframework.http.HttpHeaders
import org.springframework.http.MediaType
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.security.test.context.support.WithUserDetails
import org.springframework.test.web.servlet.delete
import org.springframework.test.web.servlet.get
import org.springframework.test.web.servlet.post
import org.springframework.test.web.servlet.put
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.handler

@org.junit.jupiter.api.DisplayName("ApiV1PostController 테스트")
class ApiV1PostControllerTest : BaseControllerIntegrationTest() {
    @Autowired
    private lateinit var postFacade: PostApplicationService

    @Autowired
    private lateinit var actorApplicationService: ActorApplicationService

    @Autowired
    private lateinit var postHitDedupService: PostHitDedupService

    @Autowired
    private lateinit var postLikeReconciliationService: PostLikeReconciliationService

    @Autowired(required = false)
    private var redisTemplate: StringRedisTemplate? = null

    @Autowired
    private lateinit var jdbcTemplate: JdbcTemplate

    @Autowired
    private lateinit var entityManager: EntityManager

    @Autowired
    private lateinit var cacheManager: CacheManager

    @AfterEach
    fun clearHitDedupState() {
        RedisTestSupport.clearKeys(redisTemplate, "post:hit:viewed:*")
        RedisTestSupport.clearKeys(redisTemplate, "post:like:liked:*")
    }

    private fun writePost(
        author: Member,
        title: String,
        content: String,
        published: Boolean = false,
        listed: Boolean = false,
        idempotencyKey: String? = null,
        contentHtml: String? = null,
        summary: String? = null,
        summaryMode: PostSummaryMode = PostSummaryMode.AUTO,
    ): Post =
        postFacade.write(
            author = author,
            title = title,
            content = content,
            published = published,
            listed = listed,
            idempotencyKey = idempotencyKey,
            contentHtml = contentHtml,
            summary = summary,
            summaryMode = summaryMode,
        )

    @Nested
    inner class Write {
        @Test
        @WithUserDetails("admin@test.com")
        fun `인증된 사용자가 글을 작성하면 제목과 내용이 저장된 게시글이 정상 생성된다`() {
            val resultActions =
                mvc.post("/post/api/v1/posts") {
                    contentType = MediaType.APPLICATION_JSON
                    content = """{"title": "제목", "content": "내용", "summaryMode": "AUTO"}"""
                }

            val responseBody = resultActions.andReturn().response.contentAsString
            val postId = JsonPath.read<Int>(responseBody, "$.data.id").toLong()
            val post = postFacade.findById(postId).getOrThrow()

            resultActions.andExpect {
                match(handler().handlerType(ApiV1PostCommandController::class.java))
                match(handler().methodName("write"))
                status { isCreated() }
                jsonPath("$.resultCode") { value("201-1") }
                jsonPath("$.msg") { value("${post.id}번 글이 작성되었습니다.") }
                jsonPath("$.data.id") { value(post.id) }
                jsonPath("$.data.authorId") { value(post.author.id) }
                jsonPath("$.data.authorName") { value(post.author.name) }
                jsonPath("$.data.title") { value("제목") }
                jsonPath("$.data.published") { value(false) }
                jsonPath("$.data.listed") { value(false) }
            }
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `성공 - 공개 글 작성`() {
            mvc
                .post("/post/api/v1/posts") {
                    contentType = MediaType.APPLICATION_JSON
                    content =
                        """{"title": "공개 글", "content": "내용", "published": true, "listed": true, "summaryMode": "AUTO"}"""
                }.andExpect {
                    match(handler().handlerType(ApiV1PostCommandController::class.java))
                    match(handler().methodName("write"))
                    status { isCreated() }
                    jsonPath("$.data.published") { value(true) }
                    jsonPath("$.data.listed") { value(true) }
                }
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `실패 - 제목 없이`() {
            mvc
                .post("/post/api/v1/posts") {
                    contentType = MediaType.APPLICATION_JSON
                    content = """{"title": "", "content": "내용"}"""
                }.andExpect {
                    match(handler().handlerType(ApiV1PostCommandController::class.java))
                    match(handler().methodName("write"))
                    status { isBadRequest() }
                    jsonPath("$.resultCode") { value("400-1") }
                }
        }

        @Test
        fun `실패 - 인증 없이`() {
            mvc
                .post("/post/api/v1/posts") {
                    contentType = MediaType.APPLICATION_JSON
                    content = """{"title": "제목", "content": "내용"}"""
                }.andExpect {
                    status { isUnauthorized() }
                    jsonPath("$.resultCode") { value("401-1") }
                    jsonPath("$.msg") { value("로그인 후 이용해주세요.") }
                }
        }

        @Test
        fun `실패 - 인증 헤더 없이 post api 접근시 401`() {
            mvc
                .post("/post/api/v1/posts") {
                    header(HttpHeaders.AUTHORIZATION, "Bearer some-token")
                    contentType = MediaType.APPLICATION_JSON
                    content = """{"title": "제목", "content": "내용"}"""
                }.andExpect {
                    status { isUnauthorized() }
                    jsonPath("$.resultCode") { value("401-8") }
                }
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `동일 Idempotency-Key 로 글 작성 요청을 재시도하면 중복 생성되지 않는다`() {
            val beforeCount = postFacade.count()
            val idempotencyKey = "same-write-key-001"

            mvc
                .post("/post/api/v1/posts") {
                    header("Idempotency-Key", idempotencyKey)
                    contentType = MediaType.APPLICATION_JSON
                    content = """{"title": "멱등 글", "content": "멱등 내용", "summaryMode": "AUTO"}"""
                }.andExpect {
                    status { isCreated() }
                }

            mvc
                .post("/post/api/v1/posts") {
                    header("Idempotency-Key", idempotencyKey)
                    contentType = MediaType.APPLICATION_JSON
                    content = """{"title": "멱등 글", "content": "멱등 내용", "summaryMode": "AUTO"}"""
                }.andExpect {
                    status { isCreated() }
                }

            val afterCount = postFacade.count()
            assertThat(afterCount).isEqualTo(beforeCount + 1)
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `contentHtml 저장 시 위험한 스크립트와 이벤트 속성은 제거된다`() {
            val resultActions =
                mvc
                    .post("/post/api/v1/posts") {
                        contentType = MediaType.APPLICATION_JSON
                        content =
                            """
                            {
                              "title": "보안 테스트",
                              "content": "본문",
                              "summaryMode": "AUTO",
                              "contentHtml": "<p onclick=\"alert('x')\">safe</p><script>alert('x')</script>"
                            }
                            """.trimIndent()
                    }.andExpect {
                        status { isCreated() }
                    }

            val responseBody = resultActions.andReturn().response.contentAsString
            val postId = JsonPath.read<Int>(responseBody, "$.data.id").toLong()
            val post = postFacade.findById(postId).getOrThrow()
            assertThat(post.contentHtml).contains("<p>safe</p>")
            assertThat(post.contentHtml).doesNotContain("onclick")
            assertThat(post.contentHtml).doesNotContain("<script")
            assertThat(post.contentHtmlHash)
                .isEqualTo(HtmlContentSanitizer.sha256Utf8(requireNotNull(post.contentHtml)))
            assertThat(post.contentHtmlSanitizerPolicyVersion)
                .isEqualTo(HtmlContentSanitizer.CURRENT_POLICY_VERSION)
            assertThat(post.contentHtmlTrustState).isEqualTo(ContentHtmlTrustState.TRUSTED_CURRENT)
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `blank contentHtml 작성은 raw와 hash 없이 rejected로 저장된다`() {
            val responseBody =
                mvc
                    .post("/post/api/v1/posts") {
                        contentType = MediaType.APPLICATION_JSON
                        content =
                            """{"title": "빈 HTML", "content": "본문", "contentHtml": "   ", "summaryMode": "AUTO"}"""
                    }.andExpect {
                        status { isCreated() }
                    }.andReturn()
                    .response
                    .contentAsString

            val post = postFacade.findById(JsonPath.read<Int>(responseBody, "$.data.id").toLong()).getOrThrow()

            assertThat(post.contentHtml).isNull()
            assertThat(post.contentHtmlHash).isNull()
            assertThat(post.contentHtmlSanitizerPolicyVersion)
                .isEqualTo(HtmlContentSanitizer.CURRENT_POLICY_VERSION)
            assertThat(post.contentHtmlTrustState).isEqualTo(ContentHtmlTrustState.REJECTED)
        }
    }

    @Nested
    inner class AdminCodeFenceContentRoundTrip {
        private val fencedMarkdown =
            """
            intro

            ```kotlin title="invalidatePost.kt"
            fun example() = Unit
            ```

            ```
            nested backticks ``` inside
            ```

            ```mermaid
            flowchart TD
              A[start] --> B[end]
            ```
            """.trimIndent()

        @Test
        @WithUserDetails("admin@test.com")
        fun `공개 글 저장 후 관리자 단건 조회는 코드펜스 본문을 원문 그대로 반환한다`() {
            val actor = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
            val post = writePost(actor, "코드펜스 공개", fencedMarkdown, true, true)
            entityManager.clear()

            val responseBody =
                mvc
                    .get("/post/api/v1/adm/posts/${post.id}")
                    .andExpect {
                        status { isOk() }
                        jsonPath("$.id") { value(post.id) }
                    }.andReturn()
                    .response
                    .contentAsString

            assertThat(JsonPath.read<String>(responseBody, "$.content")).isEqualTo(fencedMarkdown)
            assertThat(postFacade.findById(post.id).getOrThrow().content).isEqualTo(fencedMarkdown)
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `비공개 글 저장·수정 왕복 후에도 관리자 조회 코드펜스 본문이 보존된다`() {
            val actor = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
            val created = writePost(actor, "코드펜스 비공개", "draft body", false, false)
            val version = created.version ?: 0L

            postFacade.modify(
                actor,
                created,
                "코드펜스 비공개",
                fencedMarkdown,
                published = false,
                listed = false,
                expectedVersion = version,
            )
            entityManager.clear()

            val responseBody =
                mvc
                    .get("/post/api/v1/adm/posts/${created.id}")
                    .andExpect {
                        status { isOk() }
                        jsonPath("$.published") { value(false) }
                        jsonPath("$.listed") { value(false) }
                    }.andReturn()
                    .response
                    .contentAsString

            assertThat(JsonPath.read<String>(responseBody, "$.content")).isEqualTo(fencedMarkdown)
            assertThat(postFacade.findById(created.id).getOrThrow().content).isEqualTo(fencedMarkdown)
        }
    }

    @Nested
    inner class GetItem {
        @Test
        fun `성공 - 공개 글`() {
            val post = postFacade.findPagedByKw("", PostSearchSortType1.CREATED_AT, 1, 1).content.first()

            mvc.get("/post/api/v1/posts/${post.id}").andExpect {
                match(handler().handlerType(ApiV1PostPublicReadController::class.java))
                match(handler().methodName("getItem"))
                status { isOk() }
                jsonPath("$.id") { value(post.id) }
                jsonPath("$.authorId") { value(post.author.id) }
                jsonPath("$.title") { value(post.title) }
                jsonPath("$.authorProfileImageUrl") { value(post.author.publishedProfileImageUrlVersionedOrDefault) }
                jsonPath("$.authorProfileImageDirectUrl") { doesNotExist() }
                jsonPath("$.authorUsername") { doesNotExist() }
                jsonPath("$.slug") { value(post.slug) }
                jsonPath("$.published") { value(post.published) }
            }
        }

        @Test
        fun `비로그인 상세 조회는 조건부 ETag와 엣지 캐시를 제공하고 인증 요청은 private no-store로 분리한다`() {
            val post = postFacade.findPagedByKw("", PostSearchSortType1.CREATED_AT, 1, 1).content.first()
            val expectedCacheControl =
                "public, max-age=15, s-maxage=60, stale-while-revalidate=60, stale-if-error=120"

            val firstResult =
                mvc
                    .get("/post/api/v1/posts/${post.id}")
                    .andExpect {
                        status { isOk() }
                        header { string(HttpHeaders.CACHE_CONTROL, expectedCacheControl) }
                        header { string("X-Cache-Policy", PostPublicReadCachePolicies.DETAIL.name) }
                        header { exists(HttpHeaders.ETAG) }
                        header { exists("Surrogate-Key") }
                        header { exists("Cache-Tag") }
                    }.andReturn()

            val etag = requireNotNull(firstResult.response.getHeader(HttpHeaders.ETAG))
            assertThat(etag).startsWith("W/\"")
            assertThat(firstResult.response.getHeaders(HttpHeaders.VARY).joinToString(", "))
                .contains("Authorization", "Cookie")
            assertThat(firstResult.response.getHeader("Surrogate-Key"))
                .contains(PostCacheTags.DETAIL, PostCacheTags.byPostId(post.id))

            mvc
                .get("/post/api/v1/posts/${post.id}") {
                    header(HttpHeaders.IF_NONE_MATCH, etag)
                }.andExpect {
                    status { isNotModified() }
                    header { string(HttpHeaders.ETAG, etag) }
                    header { string(HttpHeaders.CACHE_CONTROL, expectedCacheControl) }
                }

            val credentialedResult =
                mvc
                    .get("/post/api/v1/posts/${post.id}") {
                        header(HttpHeaders.IF_NONE_MATCH, etag)
                        cookie(jakarta.servlet.http.Cookie("accessToken", "stale-or-active-token"))
                    }.andExpect {
                        status { isOk() }
                        header { string(HttpHeaders.CACHE_CONTROL, "private, no-store, max-age=0") }
                        header { doesNotExist(HttpHeaders.ETAG) }
                        header { doesNotExist("Surrogate-Key") }
                        header { doesNotExist("Cache-Tag") }
                    }.andReturn()
            assertThat(credentialedResult.response.getHeaders(HttpHeaders.VARY).joinToString(", "))
                .contains("Authorization", "Cookie")
        }

        @Test
        @org.springframework.transaction.annotation.Transactional(
            propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED,
        )
        fun `실제 비공개 전환은 커밋 후 상세 snapshot을 무효화하여 비로그인 조회를 404로 차단한다`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val admin = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
            val post = writePost(actor, "링크 공개 접근 검사", "캐시 본문", true, false)
            val snapshotCache = requireNotNull(cacheManager.getCache(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT))
            try {
                mvc.get("/post/api/v1/posts/${post.id}").andExpect { status { isOk() } }
                assertThat(snapshotCache.get(post.id)).isNotNull

                postFacade.modifyById(
                    actor = actor,
                    id = post.id,
                    title = post.title,
                    content = post.content,
                    published = false,
                    listed = false,
                    expectedVersion = post.version ?: 0L,
                )

                assertThat(snapshotCache.get(post.id)).isNull()
                mvc.get("/post/api/v1/posts/${post.id}").andExpect { status { isNotFound() } }
            } finally {
                runCatching {
                    postFacade.deleteById(post.id, actor)
                    postFacade.bulkActionForAdmin(
                        admin,
                        listOf(post.id),
                        com.back.boundedContexts.post.dto.AdmPostBulkActionType.HARD_DELETE,
                    )
                }
                snapshotCache.evict(post.id)
            }
        }

        @Test
        fun `비로그인 상세 조회는 merged snapshot cache를 채운다`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val post = writePost(actor, "스냅샷 캐시 테스트 글", "작은 공개 본문", true, true)
            val snapshotCache =
                cacheManager.getCache(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT)
                    ?: error("detail public snapshot cache is missing")
            snapshotCache.evict(post.id)

            mvc.get("/post/api/v1/posts/${post.id}").andExpect {
                status { isOk() }
            }

            val snapshot =
                snapshotCache.get(post.id, PublicPostDetailSnapshotCacheDto::class.java)

            assertThat(snapshot).isNotNull
            assertThat(snapshot?.id).isEqualTo(post.id)
            assertThat(snapshot?.content).isNotBlank()
        }

        @Test
        fun `공개지만 목록 미노출 글은 비로그인 상세 조회가 가능하다`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val post = writePost(actor, "링크 공개 글", "공개 상세 내용", true, false)

            mvc.get("/post/api/v1/posts/${post.id}").andExpect {
                status { isOk() }
                jsonPath("$.id") { value(post.id) }
                jsonPath("$.published") { value(true) }
                jsonPath("$.listed") { value(false) }
                jsonPath("$.title") { value("링크 공개 글") }
            }
        }

        @Test
        @WithUserDetails("user1@test.com")
        fun `실패 - 미공개 글은 작성자라도 공개 상세 엔드포인트에서 조회할 수 없다`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val post = writePost(actor, "미공개 글", "내용", false, false)

            mvc.get("/post/api/v1/posts/${post.id}").andExpect {
                status { isNotFound() }
                jsonPath("$.resultCode") { value("404-1") }
            }
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `실패 및 허용 - 비공개 글은 공개 상세에서 404이고 관리자 에디터 엔드포인트에서만 이메일 드리프트와 무관하게 조회된다`() {
            val writer = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val post = writePost(writer, "관리자 권한 확인 글", "내용", false, false)
            val admin = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
            val driftedEmail = "admin-drift-${System.currentTimeMillis()}@test.com"

            jdbcTemplate.update("update member set email = ? where id = ?", driftedEmail, admin.id)
            entityManager.clear()

            mvc.get("/post/api/v1/posts/${post.id}").andExpect {
                status { isNotFound() }
                jsonPath("$.resultCode") { value("404-1") }
            }

            mvc.get("/post/api/v1/adm/posts/${post.id}").andExpect {
                status { isOk() }
                jsonPath("$.published") { value(false) }
                jsonPath("$.actorCanModify") { value(true) }
                jsonPath("$.actorCanDelete") { value(true) }
            }
        }

        @Test
        fun `실패 - 존재하지 않는 글`() {
            mvc.get("/post/api/v1/posts/${Int.MAX_VALUE}").andExpect {
                match(handler().handlerType(ApiV1PostPublicReadController::class.java))
                match(handler().methodName("getItem"))
                status { isNotFound() }
                jsonPath("$.resultCode") { value("404-1") }
            }
        }

        @Test
        @WithUserDetails("user3@test.com")
        fun `실패 - 미공개 글 다른 사용자`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val post = writePost(actor, "미공개 글", "내용", false, false)

            mvc.get("/post/api/v1/posts/${post.id}").andExpect {
                status { isNotFound() }
                jsonPath("$.resultCode") { value("404-1") }
            }
        }
    }

    @Nested
    inner class GetItems {
        @Test
        fun `성공 - 기본값 조회`() {
            val posts = postFacade.findPagedByKw("", PostSearchSortType1.CREATED_AT, 1, 30).content

            mvc.get("/post/api/v1/posts").andExpect {
                match(handler().handlerType(ApiV1PostPublicReadController::class.java))
                match(handler().methodName("getItems"))
                status { isOk() }
                jsonPath("$.content.length()") { value(posts.size) }
            }
        }

        @Test
        fun `성공 - 페이지와 페이지 크기 경계 보정 조회`() {
            val posts = postFacade.findPagedByKw("", PostSearchSortType1.CREATED_AT, 1, 30).content

            mvc.get("/post/api/v1/posts?page=0&pageSize=31").andExpect {
                match(handler().handlerType(ApiV1PostPublicReadController::class.java))
                match(handler().methodName("getItems"))
                status { isOk() }
                jsonPath("$.content.length()") { value(posts.size) }
            }
        }

        @Test
        fun `성공 - 기본 페이징 필드 검증`() {
            val posts = postFacade.findPagedByKw("", PostSearchSortType1.CREATED_AT, 1, 5).content

            val resultActions = mvc.get("/post/api/v1/posts?page=1&pageSize=5")

            resultActions.andExpect {
                status { isOk() }
                jsonPath("$.content.length()") { value(posts.size) }
            }

            for (i in posts.indices) {
                val post = posts[i]
                resultActions.andExpect {
                    jsonPath("$.content[$i].id") { value(post.id) }
                    jsonPath("$.content[$i].authorId") { value(post.author.id) }
                    jsonPath("$.content[$i].title") { value(post.title) }
                }
            }
        }

        @Test
        fun `비공개 글은 공개 목록에서 조회되지 않는다`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val unpublishedPost = writePost(actor, "비공개 글", "비공개 내용", false, false)

            mvc.get("/post/api/v1/posts").andExpect {
                status { isOk() }
                jsonPath("$.content[*].id") { value(Matchers.not(Matchers.hasItem(unpublishedPost.id))) }
            }
        }

        @Test
        fun `공개지만 목록 미노출 글은 공개 목록에서 조회되지 않는다`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val unlistedPost = writePost(actor, "비노출 공개 글", "비노출 내용", true, false)

            mvc.get("/post/api/v1/posts").andExpect {
                status { isOk() }
                jsonPath("$.content[*].id") { value(Matchers.not(Matchers.hasItem(unlistedPost.id))) }
            }
        }

        @Test
        fun `공개 글 목록 조회는 잘못된 인증 정보가 있어도 정상 반환된다`() {
            mvc
                .get("/post/api/v1/posts") {
                    cookie(Cookie(AuthCookieNames.API_KEY, "invalid-api-key"))
                    cookie(Cookie(AuthCookieNames.ACCESS_TOKEN, "invalid-access-token"))
                    header(HttpHeaders.AUTHORIZATION, "Bearer invalid-api-key invalid-access-token")
                }.andExpect {
                    status { isOk() }
                    match(handler().handlerType(ApiV1PostPublicReadController::class.java))
                    match(handler().methodName("getItems"))
                }
        }

        @Test
        fun `feed 커서 조회는 잘못된 인증 정보가 있어도 정상 반환된다`() {
            mvc
                .get("/post/api/v1/posts/feed/cursor") {
                    param("sort", "CREATED_AT")
                    param("pageSize", "24")
                    cookie(Cookie(AuthCookieNames.API_KEY, "invalid-api-key"))
                    cookie(Cookie(AuthCookieNames.ACCESS_TOKEN, "invalid-access-token"))
                    header(HttpHeaders.AUTHORIZATION, "Bearer invalid-api-key invalid-access-token")
                }.andExpect {
                    status { isOk() }
                    match(handler().handlerType(ApiV1PostPublicReadController::class.java))
                    match(handler().methodName("getFeedByCursor"))
                }
        }

        @Test
        fun `feed 커서 조회는 HIT_COUNT 정렬을 CREATED_AT으로 폴백하지 않는다`() {
            mvc
                .get("/post/api/v1/posts/feed/cursor") {
                    param("sort", "HIT_COUNT")
                    param("pageSize", "5")
                }.andExpect {
                    status { isOk() }
                    match(handler().handlerType(ApiV1PostPublicReadController::class.java))
                    match(handler().methodName("getFeedByCursor"))
                    jsonPath("$.content") { isArray() }
                }
        }

        @Test
        fun `feed 커서 조회는 LIKES_COUNT 정렬을 허용한다`() {
            mvc
                .get("/post/api/v1/posts/feed/cursor") {
                    param("sort", "LIKES_COUNT")
                    param("pageSize", "5")
                }.andExpect {
                    status { isOk() }
                    match(handler().handlerType(ApiV1PostPublicReadController::class.java))
                    match(handler().methodName("getFeedByCursor"))
                    jsonPath("$.content") { isArray() }
                }
        }

        @Test
        fun `explore 커서 조회는 잘못된 인증 정보가 있어도 정상 반환된다`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            writePost(
                actor,
                "explore-cursor-public-${System.currentTimeMillis()}",
                """
                tags: [커서공개]

                커서 공개 검증
                """.trimIndent(),
                true,
                true,
            )

            mvc
                .get("/post/api/v1/posts/explore/cursor") {
                    param("sort", "CREATED_AT")
                    param("tag", "커서공개")
                    param("pageSize", "24")
                    cookie(Cookie(AuthCookieNames.API_KEY, "invalid-api-key"))
                    cookie(Cookie(AuthCookieNames.ACCESS_TOKEN, "invalid-access-token"))
                    header(HttpHeaders.AUTHORIZATION, "Bearer invalid-api-key invalid-access-token")
                }.andExpect {
                    status { isOk() }
                    match(handler().handlerType(ApiV1PostPublicReadController::class.java))
                    match(handler().methodName("exploreByCursor"))
                }
        }

        @Test
        fun `CREATED_AT 커서 조회는 동일 밀리초 내 다른 마이크로초 시각의 글을 누락하지 않는다`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val uniqueTag = "micros_cursor_${System.currentTimeMillis()}"
            val newerMicrosSmallerId =
                writePost(
                    actor,
                    "micros-newer-${System.currentTimeMillis()}",
                    "tags: [$uniqueTag]\n\nnewer micros post",
                    true,
                    true,
                )
            val olderMicrosLargerId =
                writePost(
                    actor,
                    "micros-older-${System.currentTimeMillis()}",
                    "tags: [$uniqueTag]\n\nolder micros post",
                    true,
                    true,
                )
            jdbcTemplate.update(
                "update post set created_at = ? where id = ?",
                java.sql.Timestamp.from(java.time.Instant.parse("2030-01-02T00:00:00.123900Z")),
                newerMicrosSmallerId.id,
            )
            jdbcTemplate.update(
                "update post set created_at = ? where id = ?",
                java.sql.Timestamp.from(java.time.Instant.parse("2030-01-02T00:00:00.123100Z")),
                olderMicrosLargerId.id,
            )
            entityManager.clear()

            val firstResponse =
                mvc
                    .get("/post/api/v1/posts/explore/cursor") {
                        param("sort", "CREATED_AT")
                        param("tag", uniqueTag)
                        param("pageSize", "1")
                    }.andExpect {
                        status { isOk() }
                        jsonPath("$.content[0].id") { value(newerMicrosSmallerId.id) }
                        jsonPath("$.hasNext") { value(true) }
                    }.andReturn()
                    .response
                    .contentAsString

            val nextCursor =
                tools.jackson.module.kotlin
                    .jacksonObjectMapper()
                    .readTree(firstResponse)
                    .get("nextCursor")
                    .asString()

            mvc
                .get("/post/api/v1/posts/explore/cursor") {
                    param("sort", "CREATED_AT")
                    param("tag", uniqueTag)
                    param("pageSize", "1")
                    param("cursor", nextCursor)
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.content[0].id") { value(olderMicrosLargerId.id) }
                }
        }

        @Test
        fun `explore 커서 cache tag는 빈 tag를 tag-specific key로 추가하지 않는다`() {
            val surrogateKeys = postExploreCursorSurrogateKeys("")

            assertThat(surrogateKeys)
                .contains(PostCacheTags.EXPLORE_CURSOR)
                .doesNotContain("post-tag-empty")
        }

        @Test
        fun `explore 커서 조회는 tag filter가 있으면 tag cache tag를 유지한다`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            writePost(
                actor,
                "explore-cursor-tag-cache-${System.currentTimeMillis()}",
                """
                tags: [커서태그]

                커서 태그 캐시 검증
                """.trimIndent(),
                true,
                true,
            )

            val expectedTag = PostCacheTags.byTag("커서태그")
            val response =
                mvc
                    .get("/post/api/v1/posts/explore/cursor") {
                        param("sort", "CREATED_AT")
                        param("tag", "커서태그")
                        param("pageSize", "24")
                    }.andExpect {
                        status { isOk() }
                        match(handler().handlerType(ApiV1PostPublicReadController::class.java))
                        match(handler().methodName("exploreByCursor"))
                        header { exists("Surrogate-Key") }
                        header { exists("Cache-Tag") }
                    }.andReturn()
                    .response

            assertThat(response.getHeader("Surrogate-Key")).contains(expectedTag)
            assertThat(response.getHeader("Cache-Tag")).contains(expectedTag)
        }

        @Test
        fun `공개 feed 조회는 ETag 조건부 요청에 304를 반환한다`() {
            val etag =
                requireNotNull(
                    mvc
                        .get("/post/api/v1/posts/feed") {
                            param("page", "1")
                            param("pageSize", "10")
                            param("sort", "CREATED_AT")
                        }.andExpect {
                            status { isOk() }
                            header { exists(HttpHeaders.ETAG) }
                        }.andReturn()
                        .response
                        .getHeader(HttpHeaders.ETAG),
                )

            assertThat(etag).isNotBlank()

            mvc
                .get("/post/api/v1/posts/feed") {
                    param("page", "1")
                    param("pageSize", "10")
                    param("sort", "CREATED_AT")
                    header(HttpHeaders.IF_NONE_MATCH, etag)
                }.andExpect {
                    status { isNotModified() }
                    header { string(HttpHeaders.ETAG, etag) }
                }
        }

        @Test
        fun `공개 feed 조회는 단일 Cache-Control 정책만 반환한다`() {
            val response =
                mvc
                    .get("/post/api/v1/posts/feed") {
                        param("page", "1")
                        param("pageSize", "10")
                        param("sort", "CREATED_AT")
                    }.andExpect {
                        status { isOk() }
                        header { exists(HttpHeaders.CACHE_CONTROL) }
                    }.andReturn()
                    .response

            val cacheControlHeaders = response.getHeaders(HttpHeaders.CACHE_CONTROL)
            assertThat(cacheControlHeaders).hasSize(1)
            assertThat(cacheControlHeaders.single())
                .contains("public")
                .contains("s-maxage")
                .contains("stale-while-revalidate")
            assertThat(response.getHeader(HttpHeaders.PRAGMA)).isNull()
            assertThat(response.getHeader(HttpHeaders.EXPIRES)).isNull()
        }

        @Test
        fun `홈 bootstrap 조회는 feed와 tags를 함께 반환하고 단일 Cache-Control 정책을 사용한다`() {
            val response =
                mvc
                    .get("/post/api/v1/posts/bootstrap") {
                        param("pageSize", "24")
                        param("sort", "CREATED_AT")
                    }.andExpect {
                        status { isOk() }
                        match(handler().handlerType(ApiV1PostPublicReadController::class.java))
                        match(handler().methodName("getBootstrap"))
                        jsonPath("$.feed.content") { isArray() }
                        jsonPath("$.tags") { isArray() }
                        header { exists(HttpHeaders.CACHE_CONTROL) }
                        header { string("X-Cache-Policy", "bootstrap-max20-smax60-swr60") }
                    }.andReturn()
                    .response

            val cacheControlHeaders = response.getHeaders(HttpHeaders.CACHE_CONTROL)
            assertThat(cacheControlHeaders).hasSize(1)
            assertThat(cacheControlHeaders.single())
                .contains("public")
                .contains("s-maxage")
                .contains("stale-while-revalidate")
            assertThat(response.getHeader(HttpHeaders.PRAGMA)).isNull()
            assertThat(response.getHeader(HttpHeaders.EXPIRES)).isNull()
        }

        @Test
        fun `홈 bootstrap 조회는 tag와 cursor 미지원 정렬을 공개 탐색 기본 정렬로 보정한다`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val uniqueTag = "bootstrap-tag-${System.currentTimeMillis()}"
            writePost(
                actor,
                "bootstrap tag post",
                """
                tags: [$uniqueTag]

                bootstrap tag 검증 본문
                """.trimIndent(),
                true,
                true,
            )

            mvc
                .get("/post/api/v1/posts/bootstrap") {
                    param("tag", uniqueTag)
                    param("pageSize", "24")
                    param("sort", PostSearchSortType1.MODIFIED_AT.name)
                }.andExpect {
                    status { isOk() }
                    match(handler().handlerType(ApiV1PostPublicReadController::class.java))
                    match(handler().methodName("getBootstrap"))
                    jsonPath("$.feed.content") { isArray() }
                    jsonPath("$.tags") { isArray() }
                    header { string("X-Cache-Policy", "bootstrap-max20-smax60-swr60") }
                }
        }

        @Test
        fun `홈 bootstrap 조회는 ETag 조건부 요청에 304를 반환한다`() {
            val etag =
                requireNotNull(
                    mvc
                        .get("/post/api/v1/posts/bootstrap") {
                            param("pageSize", "24")
                            param("sort", "CREATED_AT")
                        }.andExpect {
                            status { isOk() }
                            header { exists(HttpHeaders.ETAG) }
                        }.andReturn()
                        .response
                        .getHeader(HttpHeaders.ETAG),
                )

            assertThat(etag).isNotBlank()

            mvc
                .get("/post/api/v1/posts/bootstrap") {
                    param("pageSize", "24")
                    param("sort", "CREATED_AT")
                    header(HttpHeaders.IF_NONE_MATCH, etag)
                }.andExpect {
                    status { isNotModified() }
                    header { string(HttpHeaders.ETAG, etag) }
                }
        }

        @Test
        fun `같은 작성자의 관련 공개 글 조회는 제외 글과 limit 경계를 보정한다`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val excludedPost =
                writePost(
                    actor,
                    "related-author-excluded-${System.currentTimeMillis()}",
                    "관련 글 제외 대상",
                    true,
                    true,
                )
            val relatedPost =
                writePost(
                    actor,
                    "related-author-target-${System.currentTimeMillis()}",
                    "관련 글 조회 대상",
                    true,
                    true,
                )

            mvc
                .get("/post/api/v1/posts/related/author") {
                    param("authorId", actor.id.toString())
                    param("excludePostId", excludedPost.id.toString())
                    param("limit", "99")
                }.andExpect {
                    status { isOk() }
                    match(handler().handlerType(ApiV1PostPublicReadController::class.java))
                    match(handler().methodName("getRelatedByAuthor"))
                    jsonPath("$[*].id") { value(Matchers.hasItem(relatedPost.id.toInt())) }
                    jsonPath("$[*].id") { value(Matchers.not(Matchers.hasItem(excludedPost.id.toInt()))) }
                    header { exists(HttpHeaders.ETAG) }
                }
        }

        @Test
        fun `탐색 목록 조회는 tags 와 category 메타를 포함한다`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val uniqueTitle = "feed-meta-${System.currentTimeMillis()}"
            val postContent =
                """
                tags: [성능, 피드]
                categories: [백엔드]

                피드 메타 테스트 본문
                """.trimIndent()
            val post = writePost(actor, uniqueTitle, postContent, true, true)

            mvc
                .get("/post/api/v1/posts/explore") {
                    param("kw", uniqueTitle)
                    param("page", "1")
                    param("pageSize", "30")
                }.andExpect {
                    status { isOk() }
                    match(handler().handlerType(ApiV1PostPublicReadController::class.java))
                    match(handler().methodName("explore"))
                    jsonPath("$.content[?(@.id == ${post.id})]") { value(Matchers.not(Matchers.empty<Any>())) }
                    jsonPath("$.content[?(@.id == ${post.id})].tags[*]") { value(Matchers.hasItems("성능", "피드")) }
                    jsonPath("$.content[?(@.id == ${post.id})].category[*]") { value(Matchers.hasItem("백엔드")) }
                }
        }

        @Test
        fun `빈 kw와 tag의 CREATED_AT 탐색 조회는 추천 재정렬 없이 최신순을 유지한다`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val stamp = System.currentTimeMillis()
            val olderHighEngagementPost =
                writePost(
                    actor,
                    "explore-older-high-engagement-$stamp",
                    "조회수와 좋아요가 높지만 먼저 작성된 글",
                    true,
                    true,
                )
            val middleEngagementPost =
                writePost(
                    actor,
                    "explore-middle-$stamp",
                    "중간 시점에 작성된 글",
                    true,
                    true,
                )
            val newerPost =
                writePost(
                    actor,
                    "explore-newer-$stamp",
                    "가장 최근에 작성된 글",
                    true,
                    true,
                )

            entityManager.flush()
            jdbcTemplate.update(
                "update post set created_at = created_at - interval '2 day', published_at = coalesce(published_at, created_at) - interval '2 day' where id = ?",
                olderHighEngagementPost.id,
            )
            jdbcTemplate.update(
                "update post set created_at = created_at - interval '1 day', published_at = coalesce(published_at, created_at) - interval '1 day' where id = ?",
                middleEngagementPost.id,
            )
            setPostCounterAttr(olderHighEngagementPost.id, "hitCount", "hit_count_attr_id", 500)
            setPostCounterAttr(olderHighEngagementPost.id, "likesCount", "likes_count_attr_id", 100)
            setPostCounterAttr(middleEngagementPost.id, "hitCount", "hit_count_attr_id", 200)
            setPostCounterAttr(middleEngagementPost.id, "likesCount", "likes_count_attr_id", 50)
            entityManager.clear()
            cacheManager.getCache(PostQueryCacheNames.EXPLORE)?.clear()

            val responseBody =
                mvc
                    .get("/post/api/v1/posts/explore") {
                        param("kw", "")
                        param("tag", "")
                        param("page", "1")
                        param("pageSize", "30")
                        param("sort", "CREATED_AT")
                    }.andExpect {
                        status { isOk() }
                        match(handler().handlerType(ApiV1PostPublicReadController::class.java))
                        match(handler().methodName("explore"))
                    }.andReturn()
                    .response
                    .contentAsString

            val returnedIds = JsonPath.read<List<Number>>(responseBody, "$.content[*].id").map { it.toLong() }
            assertThat(returnedIds).contains(newerPost.id, middleEngagementPost.id, olderHighEngagementPost.id)
            assertThat(returnedIds.indexOf(newerPost.id)).isLessThan(returnedIds.indexOf(middleEngagementPost.id))
            assertThat(returnedIds.indexOf(middleEngagementPost.id)).isLessThan(returnedIds.indexOf(olderHighEngagementPost.id))

            val quickSearchResponseBody =
                mvc
                    .get("/post/api/v1/posts/explore") {
                        param("kw", "")
                        param("sort", "CREATED_AT")
                    }.andExpect {
                        status { isOk() }
                        match(handler().handlerType(ApiV1PostPublicReadController::class.java))
                        match(handler().methodName("explore"))
                    }.andReturn()
                    .response
                    .contentAsString

            val quickSearchIds = JsonPath.read<List<Number>>(quickSearchResponseBody, "$.content[*].id").map { it.toLong() }
            assertThat(quickSearchIds).contains(newerPost.id, middleEngagementPost.id, olderHighEngagementPost.id)
            assertThat(quickSearchIds.indexOf(newerPost.id)).isLessThan(quickSearchIds.indexOf(middleEngagementPost.id))
            assertThat(quickSearchIds.indexOf(middleEngagementPost.id)).isLessThan(quickSearchIds.indexOf(olderHighEngagementPost.id))
        }

        @Test
        fun `검색 목록 조회는 keyword 기준으로 공개 글을 반환한다`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val uniqueTitle = "search-list-${System.currentTimeMillis()}"
            val post =
                writePost(
                    actor,
                    uniqueTitle,
                    """
                    tags: [검색, 검증]

                    검색 API 검증 본문
                    """.trimIndent(),
                    true,
                    true,
                )

            mvc
                .get("/post/api/v1/posts/search") {
                    param("kw", uniqueTitle)
                    param("page", "1")
                    param("pageSize", "30")
                    param("sort", "CREATED_AT")
                }.andExpect {
                    status { isOk() }
                    match(handler().handlerType(ApiV1PostPublicReadController::class.java))
                    match(handler().methodName("search"))
                    jsonPath("$.content[?(@.id == ${post.id})]") { value(Matchers.not(Matchers.empty<Any>())) }
                }
        }

        @Test
        fun `검색 목록 조회는 잘못된 인증 정보가 있어도 정상 반환된다`() {
            mvc
                .get("/post/api/v1/posts/search") {
                    param("kw", "알림")
                    param("page", "1")
                    param("pageSize", "24")
                    param("sort", "CREATED_AT")
                    cookie(Cookie(AuthCookieNames.API_KEY, "invalid-api-key"))
                    cookie(Cookie(AuthCookieNames.ACCESS_TOKEN, "invalid-access-token"))
                    header(HttpHeaders.AUTHORIZATION, "Bearer invalid-api-key invalid-access-token")
                }.andExpect {
                    status { isOk() }
                    match(handler().handlerType(ApiV1PostPublicReadController::class.java))
                    match(handler().methodName("search"))
                }
        }

        @Test
        fun `검색과 태그 필터는 언더스코어 태그와 PGroonga 특수문자가 포함된 검색어를 정상 처리한다`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val suffix = System.currentTimeMillis()
            val underscoreTag = "spring_boot_$suffix"
            val keywordToken = "pgroongasafe$suffix"
            val taggedPost =
                writePost(
                    actor,
                    "언더스코어 태그 검증 글 $keywordToken",
                    """
                    tags: [$underscoreTag]

                    특수문자 검색 검증 본문입니다.
                    """.trimIndent(),
                    true,
                    true,
                )

            mvc
                .get("/post/api/v1/posts") {
                    param("tag", underscoreTag)
                    param("page", "1")
                    param("pageSize", "30")
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.content[?(@.id == ${taggedPost.id})]") { value(Matchers.not(Matchers.empty<Any>())) }
                }

            mvc
                .get("/post/api/v1/posts/search") {
                    param("kw", "\"($keywordToken)\\")
                    param("page", "1")
                    param("pageSize", "30")
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.content[?(@.id == ${taggedPost.id})]") { value(Matchers.not(Matchers.empty<Any>())) }
                }

            mvc
                .get("/post/api/v1/posts/search") {
                    param("kw", "\"((\\")
                    param("page", "1")
                    param("pageSize", "30")
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.content") { isEmpty() }
                }

            listOf("OR", "AND", "NOT", "Kotlin OR").forEach { booleanKeyword ->
                mvc
                    .get("/post/api/v1/posts/search") {
                        param("kw", booleanKeyword)
                        param("page", "1")
                        param("pageSize", "30")
                    }.andExpect {
                        status { isOk() }
                    }
            }
        }

        @Test
        fun `검색 목록 조회는 제목-태그-본문 가중치 순서로 정렬된다`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val keyword = "rank-${System.currentTimeMillis()}"
            val titleMatchedPost =
                writePost(
                    actor,
                    "제목 $keyword 매칭",
                    "제목 우선순위 검증 본문",
                    true,
                    true,
                )
            val tagMatchedPost =
                writePost(
                    actor,
                    "태그 매칭 글",
                    """
                    tags: [$keyword]

                    태그 우선순위 검증 본문
                    """.trimIndent(),
                    true,
                    true,
                )
            val contentMatchedPost =
                writePost(
                    actor,
                    "본문 매칭 글",
                    "이 글은 본문에서만 $keyword 를 포함합니다.",
                    true,
                    true,
                )

            mvc
                .get("/post/api/v1/posts/search") {
                    param("kw", keyword)
                    param("page", "1")
                    param("pageSize", "30")
                    param("sort", "CREATED_AT")
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.content.length()") { value(3) }
                    jsonPath("$.content[0].id") { value(titleMatchedPost.id) }
                    jsonPath("$.content[1].id") { value(tagMatchedPost.id) }
                    jsonPath("$.content[2].id") { value(contentMatchedPost.id) }
                }
        }

        @Test
        fun `검색 목록 조회는 keyword가 있어도 HIT_COUNT 정렬을 존중한다`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val keyword = "hitsort-${System.currentTimeMillis()}"
            val titleMatchedLowHits =
                writePost(
                    actor,
                    "제목 $keyword 매칭",
                    "조회수 정렬보다 관련도가 높은 글",
                    true,
                    true,
                )
            val contentMatchedHighHits =
                writePost(
                    actor,
                    "본문 매칭 글",
                    "이 글은 본문에서만 $keyword 를 포함합니다.",
                    true,
                    true,
                )

            setPostCounterAttr(contentMatchedHighHits.id, "hitCount", "hit_count_attr_id", 100)
            setPostCounterAttr(titleMatchedLowHits.id, "hitCount", "hit_count_attr_id", 1)
            entityManager.clear()

            mvc
                .get("/post/api/v1/posts/search") {
                    param("kw", keyword)
                    param("page", "1")
                    param("pageSize", "30")
                    param("sort", "HIT_COUNT")
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.content.length()") { value(2) }
                    jsonPath("$.content[0].id") { value(contentMatchedHighHits.id) }
                    jsonPath("$.content[1].id") { value(titleMatchedLowHits.id) }
                }
        }

        @Test
        fun `검색 목록 조회는 멀티 토큰 검색에서 구문 미일치 제목도 후보 상단에 유지한다`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val tokenA = "spring${System.currentTimeMillis()}"
            val tokenB = "websocket"
            val keyword = "$tokenA $tokenB"
            val titleMatchedPost =
                writePost(
                    actor,
                    "$tokenA 실시간 $tokenB 설계",
                    "멀티 토큰 제목 매치 검증 본문",
                    true,
                    true,
                )
            val contentPhrasePost =
                writePost(
                    actor,
                    "본문 exact phrase 매치",
                    "이 글은 본문에서만 $keyword 를 포함합니다.",
                    true,
                    true,
                )

            mvc
                .get("/post/api/v1/posts/search") {
                    param("kw", keyword)
                    param("page", "1")
                    param("pageSize", "30")
                    param("sort", PostSearchSortType1.MODIFIED_AT.name)
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.content.length()") { value(2) }
                    jsonPath("$.content[0].id") { value(titleMatchedPost.id) }
                    jsonPath("$.content[1].id") { value(contentPhrasePost.id) }
                }
        }

        @Test
        fun `검색 목록 조회는 hashtag 의도를 태그 필터로 인식한다`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val uniqueTitle = "search-hashtag-${System.currentTimeMillis()}"
            val post =
                writePost(
                    actor,
                    uniqueTitle,
                    """
                    tags: [SSE, 실시간]

                    hashtag 검색 의도 테스트 본문
                    """.trimIndent(),
                    true,
                    true,
                )

            mvc
                .get("/post/api/v1/posts/search") {
                    param("kw", "#SSE")
                    param("page", "1")
                    param("pageSize", "30")
                    param("sort", "CREATED_AT")
                }.andExpect {
                    status { isOk() }
                    match(handler().handlerType(ApiV1PostPublicReadController::class.java))
                    match(handler().methodName("search"))
                    jsonPath("$.content[?(@.id == ${post.id})]") { value(Matchers.not(Matchers.empty<Any>())) }
                    jsonPath("$.content[?(@.id == ${post.id})].tags[*]") { value(Matchers.hasItem("SSE")) }
                }
        }

        @Test
        fun `검색 목록 조회는 tag prefix 의도를 태그 필터로 인식한다`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val uniqueTitle = "search-tag-prefix-${System.currentTimeMillis()}"
            val post =
                writePost(
                    actor,
                    uniqueTitle,
                    """
                    tags: [Kotlin, JVM]

                    tag prefix 검색 의도 테스트 본문
                    """.trimIndent(),
                    true,
                    true,
                )

            mvc
                .get("/post/api/v1/posts/search") {
                    param("kw", "tag:Kotlin")
                    param("page", "1")
                    param("pageSize", "30")
                    param("sort", "CREATED_AT")
                }.andExpect {
                    status { isOk() }
                    match(handler().handlerType(ApiV1PostPublicReadController::class.java))
                    match(handler().methodName("search"))
                    jsonPath("$.content[?(@.id == ${post.id})]") { value(Matchers.not(Matchers.empty<Any>())) }
                    jsonPath("$.content[?(@.id == ${post.id})].tags[*]") { value(Matchers.hasItem("Kotlin")) }
                }
        }

        @Test
        fun `탐색 목록 조회는 tag 파라미터로 필터링된다`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val uniqueTitle = "tag-filter-${System.currentTimeMillis()}"
            val post =
                writePost(
                    actor,
                    uniqueTitle,
                    """
                    tags: [SSE, 실시간]

                    태그 필터 검증 본문
                    """.trimIndent(),
                    true,
                    true,
                )

            mvc
                .get("/post/api/v1/posts/explore") {
                    param("kw", "")
                    param("tag", "SSE")
                    param("page", "1")
                    param("pageSize", "30")
                    param("sort", "CREATED_AT")
                }.andExpect {
                    status { isOk() }
                    match(handler().handlerType(ApiV1PostPublicReadController::class.java))
                    match(handler().methodName("explore"))
                    jsonPath("$.content[?(@.id == ${post.id})]") { value(Matchers.not(Matchers.empty<Any>())) }
                    jsonPath("$.content[?(@.id == ${post.id})].tags[*]") { value(Matchers.hasItem("SSE")) }
                }
        }

        @Test
        fun `태그 집계 조회는 공개 목록의 태그 카운트를 반환한다`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            writePost(
                actor,
                "tags-aggregation-${System.currentTimeMillis()}",
                """
                tags: [운영, 운영, 성능]

                본문
                """.trimIndent(),
                true,
                true,
            )

            mvc
                .get("/post/api/v1/posts/tags")
                .andExpect {
                    status { isOk() }
                    match(handler().handlerType(ApiV1PostPublicReadController::class.java))
                    match(handler().methodName("getTags"))
                    jsonPath("$[*].tag") { value(Matchers.hasItems("운영", "성능")) }
                    jsonPath("$[?(@.tag == '운영')].count") { value(Matchers.hasItem(Matchers.greaterThanOrEqualTo(1))) }
                }
        }

        @Test
        fun `태그 집계 조회는 public Cache-Control 정책을 반환한다`() {
            val response =
                mvc
                    .get("/post/api/v1/posts/tags")
                    .andExpect {
                        status { isOk() }
                        header { exists(HttpHeaders.CACHE_CONTROL) }
                    }.andReturn()
                    .response

            val cacheControlHeaders = response.getHeaders(HttpHeaders.CACHE_CONTROL)
            assertThat(cacheControlHeaders).hasSize(1)
            assertThat(cacheControlHeaders.single())
                .contains("public")
                .contains("s-maxage")
                .contains("stale-while-revalidate")
                .doesNotContain("no-store")
        }

        @Test
        fun `인증 필요 API는 Cache-Control 누락 시 private no-store 기본값을 반환한다`() {
            mvc
                .get("/post/api/v1/posts/mine")
                .andExpect {
                    status { isUnauthorized() }
                    header { string(HttpHeaders.CACHE_CONTROL, "private, no-store, max-age=0") }
                    header { string(HttpHeaders.PRAGMA, "no-cache") }
                }
        }
    }

    @Nested
    inner class Modify {
        @Test
        @WithUserDetails("admin@test.com")
        fun `인증된 작성자가 기존 글 수정 요청 시 글이 정상 변경된다`() {
            val actor = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
            val post = writePost(actor, "원래 제목", "원래 내용", true, true)
            val version = post.version ?: 0L

            mvc
                .put("/post/api/v1/posts/${post.id}") {
                    contentType = MediaType.APPLICATION_JSON
                    content = """{"title": "제목 new", "content": "내용 new", "version": $version}"""
                }.andExpect {
                    match(handler().handlerType(ApiV1PostCommandController::class.java))
                    match(handler().methodName("modify"))
                    status { isOk() }
                    jsonPath("$.resultCode") { value("200-1") }
                    jsonPath("$.msg") { value("${post.id}번 글이 수정되었습니다.") }
                }
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `성공 - 관리자가 다른 사람 글 수정`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val post = writePost(actor, "원래 제목", "원래 내용", true, true)
            val version = post.version ?: 0L

            mvc
                .put("/post/api/v1/posts/${post.id}") {
                    contentType = MediaType.APPLICATION_JSON
                    content = """{"title": "관리자 수정 제목", "content": "관리자 수정 내용", "version": $version}"""
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.resultCode") { value("200-1") }
                    jsonPath("$.data.id") { value(post.id) }
                    jsonPath("$.data.title") { value("관리자 수정 제목") }
                }
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `관리자 role 인증은 이메일 드리프트가 있어도 다른 사람 글 수정을 허용한다`() {
            val writer = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val post = writePost(writer, "원래 제목", "원래 내용", true, true)
            val admin = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
            val driftedEmail = "admin-drift-${System.currentTimeMillis()}@test.com"
            val version = post.version ?: 0L

            jdbcTemplate.update("update member set email = ? where id = ?", driftedEmail, admin.id)
            entityManager.clear()

            mvc
                .put("/post/api/v1/posts/${post.id}") {
                    contentType = MediaType.APPLICATION_JSON
                    content = """{"title": "관리자 수정 제목", "content": "관리자 수정 내용", "version": $version}"""
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.resultCode") { value("200-1") }
                    jsonPath("$.data.id") { value(post.id) }
                    jsonPath("$.data.title") { value("관리자 수정 제목") }
                }
        }

        @Test
        @WithUserDetails("user3@test.com")
        fun `실패 - 권한 없음`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val post = writePost(actor, "원래 제목", "원래 내용", true, true)
            val version = post.version ?: 0L

            mvc
                .put("/post/api/v1/posts/${post.id}") {
                    contentType = MediaType.APPLICATION_JSON
                    content = """{"title": "제목 new", "content": "내용 new", "version": $version}"""
                }.andExpect {
                    status { isForbidden() }
                    jsonPath("$.resultCode") { value("403-1") }
                    jsonPath("$.msg") { value("권한이 없습니다.") }
                }
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `published false로 수정하면 listed가 자동으로 false가 된다`() {
            val actor = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
            val post = writePost(actor, "공개 글", "내용", true, true)
            val version = post.version ?: 0L

            mvc
                .put("/post/api/v1/posts/${post.id}") {
                    contentType = MediaType.APPLICATION_JSON
                    content = """{"title": "공개 글", "content": "내용", "published": false, "version": $version}"""
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.data.published") { value(false) }
                    jsonPath("$.data.listed") { value(false) }
                }
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `실패 - 존재하지 않는 글`() {
            mvc
                .put("/post/api/v1/posts/${Int.MAX_VALUE}") {
                    contentType = MediaType.APPLICATION_JSON
                    content = """{"title": "제목 new", "content": "내용 new", "version": 0}"""
                }.andExpect {
                    status { isNotFound() }
                    jsonPath("$.resultCode") { value("404-1") }
                }
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `실패 - version 없이 수정 요청하면 400`() {
            val actor = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
            val post = writePost(actor, "원래 제목", "원래 내용", true, true)

            mvc
                .put("/post/api/v1/posts/${post.id}") {
                    contentType = MediaType.APPLICATION_JSON
                    content = """{"title": "제목 new", "content": "내용 new"}"""
                }.andExpect {
                    status { isBadRequest() }
                }
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `실패 - 요청 version 이 현재 version 과 다르면 409`() {
            val actor = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
            val post = writePost(actor, "원래 제목", "원래 내용", true, true)
            val staleVersion = (post.version ?: 0L) + 1

            mvc
                .put("/post/api/v1/posts/${post.id}") {
                    contentType = MediaType.APPLICATION_JSON
                    content = """{"title": "제목 new", "content": "내용 new", "version": $staleVersion}"""
                }.andExpect {
                    status { isConflict() }
                    jsonPath("$.resultCode") { value("409-10") }
                }
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `글 수정 시 contentHtml 은 sanitize 후 저장된다`() {
            val actor = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
            val post = writePost(actor, "원본", "원본 본문", true, true)
            val version = post.version ?: 0L

            mvc
                .put("/post/api/v1/posts/${post.id}") {
                    contentType = MediaType.APPLICATION_JSON
                    content =
                        """
                        {
                          "title": "수정 제목",
                          "content": "수정 본문",
                          "version": $version,
                          "contentHtml": "<a href=\"javascript:alert(1)\">link</a><img src=\"https://example.com/a.png\" onerror=\"alert(1)\" />"
                        }
                        """.trimIndent()
                }.andExpect {
                    status { isOk() }
                }

            val modified = postFacade.findById(post.id).getOrThrow()
            assertThat(modified.contentHtml).doesNotContain("javascript:")
            assertThat(modified.contentHtml).doesNotContain("onerror")
            assertThat(modified.contentHtml).contains("<a>link</a>")
            assertThat(modified.contentHtml).contains("""<img src="https://example.com/a.png">""")
            assertThat(modified.contentHtmlHash)
                .isEqualTo(HtmlContentSanitizer.sha256Utf8(requireNotNull(modified.contentHtml)))
            assertThat(modified.contentHtmlSanitizerPolicyVersion)
                .isEqualTo(HtmlContentSanitizer.CURRENT_POLICY_VERSION)
            assertThat(modified.contentHtmlTrustState).isEqualTo(ContentHtmlTrustState.TRUSTED_CURRENT)

            mvc
                .put("/post/api/v1/posts/${post.id}") {
                    contentType = MediaType.APPLICATION_JSON
                    content =
                        """
                        {
                          "title": "수정 제목 2",
                          "content": "수정 본문 2",
                          "version": ${requireNotNull(modified.version)}
                        }
                        """.trimIndent()
                }.andExpect {
                    status { isOk() }
                }

            val preserved = postFacade.findById(post.id).getOrThrow()
            assertThat(preserved.contentHtml).isEqualTo(modified.contentHtml)
            assertThat(preserved.contentHtmlHash).isEqualTo(modified.contentHtmlHash)
            assertThat(preserved.contentHtmlSanitizerPolicyVersion)
                .isEqualTo(modified.contentHtmlSanitizerPolicyVersion)
            assertThat(preserved.contentHtmlTrustState).isEqualTo(modified.contentHtmlTrustState)
        }
    }

    @Nested
    inner class Delete {
        @Test
        @WithUserDetails("admin@test.com")
        fun `작성자가 본인 글 삭제 요청 시 삭제가 성공적으로 처리된다`() {
            val actor = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
            val post = writePost(actor, "삭제할 글", "내용", true, true)

            mvc.delete("/post/api/v1/posts/${post.id}").andExpect {
                match(handler().handlerType(ApiV1PostCommandController::class.java))
                match(handler().methodName("delete"))
                status { isOk() }
                jsonPath("$.resultCode") { value("200-1") }
                jsonPath("$.msg") { value("${post.id}번 글이 삭제되었습니다.") }
            }
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `legacy version null 글도 삭제 요청이 성공한다`() {
            val actor = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
            val post = writePost(actor, "legacy-version-null-${System.currentTimeMillis()}", "내용", true, true)

            jdbcTemplate.update("update post set version = null where id = ?", post.id)
            entityManager.clear()

            mvc.delete("/post/api/v1/posts/${post.id}").andExpect {
                status { isOk() }
                jsonPath("$.resultCode") { value("200-1") }
                jsonPath("$.msg") { value("${post.id}번 글이 삭제되었습니다.") }
            }
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `성공 - 관리자가 다른 사람 글 삭제`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val post = writePost(actor, "삭제될 글", "내용", true, true)

            mvc.delete("/post/api/v1/posts/${post.id}").andExpect {
                status { isOk() }
                jsonPath("$.resultCode") { value("200-1") }
            }
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `관리자 role 인증은 이메일 드리프트가 있어도 다른 사람 글 삭제를 허용한다`() {
            val writer = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val post = writePost(writer, "삭제될 글", "내용", true, true)
            val admin = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
            val driftedEmail = "admin-drift-${System.currentTimeMillis()}@test.com"

            jdbcTemplate.update("update member set email = ? where id = ?", driftedEmail, admin.id)
            entityManager.clear()

            mvc.delete("/post/api/v1/posts/${post.id}").andExpect {
                status { isOk() }
                jsonPath("$.resultCode") { value("200-1") }
            }
        }

        @Test
        @WithUserDetails("user3@test.com")
        fun `실패 - 권한 없음`() {
            val actor = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val post = writePost(actor, "다른 사람 글", "내용", true, true)

            mvc.delete("/post/api/v1/posts/${post.id}").andExpect {
                status { isForbidden() }
                jsonPath("$.resultCode") { value("403-1") }
                jsonPath("$.msg") { value("권한이 없습니다.") }
            }
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `실패 - 존재하지 않는 글`() {
            mvc.delete("/post/api/v1/posts/${Int.MAX_VALUE}").andExpect {
                status { isNotFound() }
                jsonPath("$.resultCode") { value("404-1") }
            }
        }
    }

    @Nested
    inner class IncrementHit {
        @Test
        fun `글 조회가 호출되면 조회수 증가가 정상 반영된다`() {
            val post = postFacade.findPagedByKw("", PostSearchSortType1.CREATED_AT, 1, 1).content.first()
            val initialHitCount = post.hitCount

            mvc
                .post("/post/api/v1/posts/${post.id}/hit") {
                    header("X-Forwarded-For", "203.0.113.10")
                    header(HttpHeaders.USER_AGENT, "JUnit-hit-single")
                }.andExpect {
                    match(handler().handlerType(ApiV1PostInteractionController::class.java))
                    match(handler().methodName("incrementHit"))
                    status { isOk() }
                    jsonPath("$.resultCode") { value("200-1") }
                    jsonPath("$.msg") { value("조회수를 반영했습니다.") }
                    jsonPath("$.data.hitCount") { value(initialHitCount + 1) }
                }
        }

        @Test
        fun `실패 - 존재하지 않는 글`() {
            mvc.post("/post/api/v1/posts/${Int.MAX_VALUE}/hit").andExpect {
                status { isNotFound() }
                jsonPath("$.resultCode") { value("404-1") }
            }
        }

        @Test
        fun `같은 방문자의 반복 조회는 일정 시간 동안 한번만 반영된다`() {
            val post = postFacade.findPagedByKw("", PostSearchSortType1.CREATED_AT, 1, 1).content.first()
            val initialHitCount = post.hitCount

            mvc
                .post("/post/api/v1/posts/${post.id}/hit") {
                    header("X-Forwarded-For", "203.0.113.11")
                    header(HttpHeaders.USER_AGENT, "JUnit-hit-dedup")
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.data.hitCount") { value(initialHitCount + 1) }
                }

            mvc
                .post("/post/api/v1/posts/${post.id}/hit") {
                    header("X-Forwarded-For", "203.0.113.11")
                    header(HttpHeaders.USER_AGENT, "JUnit-hit-dedup")
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.data.hitCount") { value(initialHitCount + 1) }
                }
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `관리자 role 인증은 이메일 드리프트가 있어도 비공개 글 조회수 반영을 허용한다`() {
            val writer = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val post = writePost(writer, "비공개 조회수 점검", "내용", false, false)
            val admin = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
            val driftedEmail = "admin-drift-${System.currentTimeMillis()}@test.com"
            val initialHitCount = post.hitCount

            jdbcTemplate.update("update member set email = ? where id = ?", driftedEmail, admin.id)
            entityManager.clear()

            mvc
                .post("/post/api/v1/posts/${post.id}/hit") {
                    header("X-Forwarded-For", "203.0.113.12")
                    header(HttpHeaders.USER_AGENT, "JUnit-hit-admin-drift")
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.resultCode") { value("200-1") }
                    jsonPath("$.data.hitCount") { value(initialHitCount + 1) }
                }
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `조회수 증가는 게시글의 version과 modifiedAt을 변경하지 않아 이후 편집이 충돌하지 않는다`() {
            val actor = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
            val post = writePost(actor, "조회수 버전 보존 글", "원래 내용", true, true)
            entityManager.flush()
            entityManager.clear()
            val persistedBeforeHit = postFacade.findById(post.id).getOrThrow()
            val initialVersion = persistedBeforeHit.version ?: 0L
            val initialModifiedAt = persistedBeforeHit.modifiedAt

            mvc
                .post("/post/api/v1/posts/${post.id}/hit") {
                    header("X-Forwarded-For", "203.0.113.99")
                    header(HttpHeaders.USER_AGENT, "JUnit-hit-version-check")
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.data.hitCount") { value(1) }
                }

            entityManager.flush()
            entityManager.clear()
            val persistedAfterHit = postFacade.findById(post.id).getOrThrow()
            assertThat(persistedAfterHit.hitCount).isEqualTo(1)
            assertThat(persistedAfterHit.version).isEqualTo(initialVersion)
            assertThat(persistedAfterHit.modifiedAt).isEqualTo(initialModifiedAt)

            mvc
                .put("/post/api/v1/posts/${post.id}") {
                    contentType = MediaType.APPLICATION_JSON
                    content = """{"title": "조회수 이후 수정 제목", "content": "조회수 이후 수정 내용", "version": $initialVersion}"""
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.resultCode") { value("200-1") }
                }
        }

        @Test
        fun `실패 - 비공개 글에 대한 비소유자 조회수 반영 요청은 404를 반환한다`() {
            val writer = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val privatePost = writePost(writer, "비공개 글 존재 은닉", "내용", false, false)

            mvc
                .post("/post/api/v1/posts/${privatePost.id}/hit") {
                    header("X-Forwarded-For", "203.0.113.100")
                    header(HttpHeaders.USER_AGENT, "JUnit-hit-private-404")
                }.andExpect {
                    status { isNotFound() }
                    jsonPath("$.resultCode") { value("404-1") }
                }
        }
    }

    @Nested
    inner class ToggleLike {
        @Test
        fun `익명 방문자의 좋아요 요청은 멱등하게 1회만 증가하고 version과 modifiedAt을 보존한다`() {
            val actor = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
            val post = writePost(actor, "좋아요 멱등 검증 글", "내용", true, true)
            entityManager.flush()
            entityManager.clear()
            val persistedBeforeLike = postFacade.findById(post.id).getOrThrow()
            val initialLikesCount = persistedBeforeLike.likesCount
            val initialVersion = persistedBeforeLike.version ?: 0L
            val initialModifiedAt = persistedBeforeLike.modifiedAt

            mvc
                .put("/post/api/v1/posts/${post.id}/like") {
                    header("X-Forwarded-For", "203.0.113.20")
                    header(HttpHeaders.USER_AGENT, "JUnit-like-idempotent")
                }.andExpect {
                    match(handler().handlerType(ApiV1PostInteractionController::class.java))
                    match(handler().methodName("like"))
                    status { isOk() }
                    jsonPath("$.resultCode") { value("200-1") }
                    jsonPath("$.msg") { value("좋아요를 반영했습니다.") }
                    jsonPath("$.data.liked") { value(true) }
                    jsonPath("$.data.likesCount") { value(initialLikesCount + 1) }
                }

            mvc
                .put("/post/api/v1/posts/${post.id}/like") {
                    header("X-Forwarded-For", "203.0.113.20")
                    header(HttpHeaders.USER_AGENT, "JUnit-like-idempotent")
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.resultCode") { value("200-1") }
                    jsonPath("$.data.liked") { value(true) }
                    jsonPath("$.data.likesCount") { value(initialLikesCount + 1) }
                }

            entityManager.flush()
            entityManager.clear()
            val persistedAfterLike = postFacade.findById(post.id).getOrThrow()
            assertThat(persistedAfterLike.likesCount).isEqualTo(initialLikesCount + 1)
            assertThat(persistedAfterLike.version).isEqualTo(initialVersion)
            assertThat(persistedAfterLike.modifiedAt).isEqualTo(initialModifiedAt)
        }

        @Test
        fun `익명 방문자의 좋아요 취소 요청은 이전 좋아요가 있을 때 1회만 감소하고 재요청에 멱등하다`() {
            val actor = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
            val post = writePost(actor, "좋아요 취소 멱등 검증 글", "내용", true, true)
            entityManager.flush()
            entityManager.clear()
            val persistedBeforeLike = postFacade.findById(post.id).getOrThrow()
            val initialLikesCount = persistedBeforeLike.likesCount
            val initialVersion = persistedBeforeLike.version ?: 0L
            val initialModifiedAt = persistedBeforeLike.modifiedAt

            mvc
                .put("/post/api/v1/posts/${post.id}/like") {
                    header("X-Forwarded-For", "203.0.113.21")
                    header(HttpHeaders.USER_AGENT, "JUnit-unlike-idempotent")
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.data.liked") { value(true) }
                    jsonPath("$.data.likesCount") { value(initialLikesCount + 1) }
                }

            entityManager.flush()
            entityManager.clear()

            mvc
                .delete("/post/api/v1/posts/${post.id}/like") {
                    header("X-Forwarded-For", "203.0.113.21")
                    header(HttpHeaders.USER_AGENT, "JUnit-unlike-idempotent")
                }.andExpect {
                    match(handler().handlerType(ApiV1PostInteractionController::class.java))
                    match(handler().methodName("unlike"))
                    status { isOk() }
                    jsonPath("$.resultCode") { value("200-1") }
                    jsonPath("$.msg") { value("좋아요 취소를 반영했습니다.") }
                    jsonPath("$.data.liked") { value(false) }
                    jsonPath("$.data.likesCount") { value(initialLikesCount) }
                }

            mvc
                .delete("/post/api/v1/posts/${post.id}/like") {
                    header("X-Forwarded-For", "203.0.113.21")
                    header(HttpHeaders.USER_AGENT, "JUnit-unlike-idempotent")
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.resultCode") { value("200-1") }
                    jsonPath("$.data.liked") { value(false) }
                    jsonPath("$.data.likesCount") { value(initialLikesCount) }
                }

            entityManager.flush()
            entityManager.clear()
            val persistedAfterUnlike = postFacade.findById(post.id).getOrThrow()
            assertThat(persistedAfterUnlike.likesCount).isEqualTo(initialLikesCount)
            assertThat(persistedAfterUnlike.version).isEqualTo(initialVersion)
            assertThat(persistedAfterUnlike.modifiedAt).isEqualTo(initialModifiedAt)
        }

        @Test
        fun `실패 - 비공개 글에 대한 비로그인 방문자의 좋아요 및 좋아요 취소 요청은 404를 반환한다`() {
            val writer = actorApplicationService.findByEmail("user1@test.com").getOrThrow()
            val privatePost = writePost(writer, "비공개 글 좋아요 차단", "내용", false, false)

            mvc
                .put("/post/api/v1/posts/${privatePost.id}/like") {
                    header("X-Forwarded-For", "203.0.113.22")
                    header(HttpHeaders.USER_AGENT, "JUnit-like-private-404")
                }.andExpect {
                    status { isNotFound() }
                    jsonPath("$.resultCode") { value("404-1") }
                }

            mvc
                .delete("/post/api/v1/posts/${privatePost.id}/like") {
                    header("X-Forwarded-For", "203.0.113.22")
                    header(HttpHeaders.USER_AGENT, "JUnit-like-private-404")
                }.andExpect {
                    status { isNotFound() }
                    jsonPath("$.resultCode") { value("404-1") }
                }
        }

        @Test
        fun `좋아요 정합성 보정 서비스는 flush 및 clear 이후에도 삭제된 글을 건너뛰고 post_attr와 post의 likes_count를 영속화하며 version과 modifiedAt을 보존한다`() {
            val actor = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
            val post = writePost(actor, "좋아요 정합성 보정 영속화 검증 글", "내용", true, true)
            val deletedPost = writePost(actor, "삭제된 좋아요 정합성 보정 제외 글", "내용", true, true)
            setPostCounterAttr(post.id, "likesCount", "likes_count_attr_id", 0)
            setPostCounterAttr(deletedPost.id, "likesCount", "likes_count_attr_id", 2)
            jdbcTemplate.update(
                "update post_attr set modified_at = now() where subject_id in (?, ?) and name = 'likesCount'",
                post.id,
                deletedPost.id,
            )
            postFacade.delete(deletedPost, actor)
            jdbcTemplate.update(
                "insert into post_like (id, liker_id, post_id) values (nextval('post_like_seq'), ?, ?)",
                actor.id,
                post.id,
            )
            jdbcTemplate.update(
                "update post set likes_count = 3 where id = ?",
                post.id,
            )
            entityManager.flush()
            entityManager.clear()
            val persistedBeforeReconcile = postFacade.findById(post.id).getOrThrow()
            val initialVersion = persistedBeforeReconcile.version ?: 0L
            val initialModifiedAt = persistedBeforeReconcile.modifiedAt
            entityManager.clear()

            val correctedCount = postLikeReconciliationService.reconcileRecentlyTouchedPosts(24, 500)
            entityManager.flush()
            entityManager.clear()

            val persistedAfterReconcile = postFacade.findById(post.id).getOrThrow()
            val persistedAttrIntValue =
                jdbcTemplate.queryForObject(
                    "select int_value from post_attr where subject_id = ? and name = 'likesCount'",
                    Int::class.java,
                    post.id,
                )

            assertThat(correctedCount).isGreaterThanOrEqualTo(1)
            assertThat(persistedAfterReconcile.likesCount).isEqualTo(1)
            assertThat(persistedAttrIntValue).isEqualTo(1)
            assertThat(persistedAfterReconcile.version).isEqualTo(initialVersion)
            assertThat(persistedAfterReconcile.modifiedAt).isEqualTo(initialModifiedAt)
        }
    }

    @Nested
    inner class GetMine {
        @Test
        @WithUserDetails("admin@test.com")
        fun `성공 - 내 글 목록 조회`() {
            mvc.get("/post/api/v1/posts/mine?page=1&pageSize=10").andExpect {
                match(handler().handlerType(ApiV1PostCommandController::class.java))
                match(handler().methodName("getMine"))
                status { isOk() }
                jsonPath("$.content") { isArray() }
            }
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `성공 - 키워드 검색`() {
            val actor = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
            val targetPost = writePost(actor, "내 검색 키워드 글", "검색 검증 글")

            mvc
                .get("/post/api/v1/posts/mine") {
                    param("page", "1")
                    param("pageSize", "10")
                    param("kw", "검색")
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.content[?(@.id == ${targetPost.id})]") { value(Matchers.not(Matchers.empty<Any>())) }
                    jsonPath("$.content[?(@.authorId == ${actor.id})]") { value(Matchers.not(Matchers.empty<Any>())) }
                }
        }

        @Test
        fun `실패 - 인증 없이`() {
            mvc.get("/post/api/v1/posts/mine?page=1&pageSize=10").andExpect {
                status { isUnauthorized() }
                jsonPath("$.resultCode") { value("401-1") }
            }
        }
    }

    @Nested
    inner class GetOrCreateTemp {
        @Test
        @WithUserDetails("admin@test.com")
        fun `성공 - 새 임시글`() {
            mvc.post("/post/api/v1/posts/temp").andExpect {
                match(handler().handlerType(ApiV1PostDraftController::class.java))
                match(handler().methodName("getOrCreateTemp"))
                status { isCreated() }
                jsonPath("$.resultCode") { value("201-1") }
                jsonPath("$.data.published") { value(false) }
                jsonPath("$.data.listed") { value(false) }
                jsonPath("$.data.tempDraft") { value(true) }
            }
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `성공 - 기존 임시글`() {
            mvc.post("/post/api/v1/posts/temp")

            mvc.post("/post/api/v1/posts/temp").andExpect {
                status { isOk() }
                jsonPath("$.resultCode") { value("200-1") }
                jsonPath("$.msg") { value("기존 임시저장 글을 불러옵니다.") }
                jsonPath("$.data.tempDraft") { value(true) }
            }
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `성공 - 임시글 작성 완료 후에는 새 임시글을 다시 만든다`() {
            val firstTemp =
                mvc
                    .post("/post/api/v1/posts/temp")
                    .andReturn()
                    .response
                    .contentAsString
            val firstTempId = JsonPath.read<Int>(firstTemp, "$.data.id")
            val firstTempVersion = JsonPath.read<Int>(firstTemp, "$.data.version")

            mvc
                .put("/post/api/v1/posts/$firstTempId") {
                    contentType = MediaType.APPLICATION_JSON
                    content =
                        """
                        {
                          "title": "비공개 초안",
                          "content": "완성된 새 글",
                          "published": false,
                          "listed": false,
                          "version": $firstTempVersion
                        }
                        """.trimIndent()
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.data.listed") { value(false) }
                }

            mvc.post("/post/api/v1/posts/temp").andExpect {
                status { isCreated() }
                jsonPath("$.data.id") { value(org.hamcrest.Matchers.not(firstTempId)) }
                jsonPath("$.data.tempDraft") { value(true) }
            }
        }

        @Test
        fun `실패 - 인증 없이`() {
            mvc.post("/post/api/v1/posts/temp").andExpect {
                status { isUnauthorized() }
                jsonPath("$.resultCode") { value("401-1") }
            }
        }
    }

    @Nested
    inner class AdmDeletedList {
        @Test
        @WithUserDetails("admin@test.com")
        fun `soft delete 글은 관리자 기본 목록에서 제외되고 deleted 목록에서 조회된다`() {
            val actor = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
            val uniqueTitle = "삭제 목록 대상-${System.currentTimeMillis()}"
            val post = writePost(actor, uniqueTitle, "삭제 목록 테스트 본문", true, true)
            postFacade.delete(post, actor)

            mvc
                .get("/post/api/v1/adm/posts") {
                    param("kw", uniqueTitle)
                    param("page", "1")
                    param("pageSize", "30")
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.content.length()") { value(0) }
                }

            mvc
                .get("/post/api/v1/adm/posts/deleted") {
                    param("kw", uniqueTitle)
                    param("page", "1")
                    param("pageSize", "30")
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.content.length()") { value(1) }
                    jsonPath("$.content[0].id") { value(post.id) }
                    jsonPath("$.content[0].title") { value(uniqueTitle) }
                    jsonPath("$.content[0].deletedAt") { Matchers.not(Matchers.blankString()) }
                }
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `deleted 목록은 페이지네이션과 검색어가 적용된다`() {
            val actor = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
            val prefix = "삭제탭-페이지"

            repeat(3) { idx ->
                val post = writePost(actor, "$prefix-$idx", "페이지네이션", true, true)
                postFacade.delete(post, actor)
            }

            mvc
                .get("/post/api/v1/adm/posts/deleted") {
                    param("kw", prefix)
                    param("page", "1")
                    param("pageSize", "2")
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.content.length()") { value(2) }
                    jsonPath("$.pageable.totalElements") { value(3) }
                    jsonPath("$.content[*].title") { value(Matchers.everyItem(Matchers.containsString(prefix))) }
                }
        }

        @Test
        @WithUserDetails("user1@test.com")
        fun `일반 사용자는 deleted 목록을 조회할 수 없다`() {
            mvc.get("/post/api/v1/adm/posts/deleted").andExpect {
                status { isForbidden() }
                jsonPath("$.resultCode") { value("403-1") }
            }
        }

        @Test
        fun `비로그인 사용자는 deleted 목록을 조회할 수 없다`() {
            mvc.get("/post/api/v1/adm/posts/deleted").andExpect {
                status { isUnauthorized() }
                jsonPath("$.resultCode") { value("401-1") }
            }
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `관리자는 deleted 글을 복구할 수 있다`() {
            val actor = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
            val uniqueTitle = "복구 대상-${System.currentTimeMillis()}"
            val post = writePost(actor, uniqueTitle, "복구 테스트 본문", true, true)
            postFacade.delete(post, actor)

            mvc
                .post("/post/api/v1/adm/posts/${post.id}/restore")
                .andExpect {
                    status { isOk() }
                    jsonPath("$.resultCode") { value("200-1") }
                    jsonPath("$.data.id") { value(post.id) }
                }

            mvc
                .get("/post/api/v1/adm/posts/${post.id}")
                .andExpect {
                    status { isOk() }
                    jsonPath("$.id") { value(post.id) }
                    jsonPath("$.title") { value(uniqueTitle) }
                }

            mvc
                .get("/post/api/v1/adm/posts/deleted") {
                    param("kw", uniqueTitle)
                    param("page", "1")
                    param("pageSize", "30")
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.content.length()") { value(0) }
                }
        }

        @Test
        @WithUserDetails("admin@test.com")
        fun `관리자는 deleted 글을 영구삭제할 수 있다`() {
            val actor = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
            val uniqueTitle = "영구삭제 대상-${System.currentTimeMillis()}"
            val post = writePost(actor, uniqueTitle, "영구삭제 테스트 본문", true, true)
            postFacade.delete(post, actor)

            mvc
                .delete("/post/api/v1/adm/posts/${post.id}/hard")
                .andExpect {
                    status { isOk() }
                    jsonPath("$.resultCode") { value("200-1") }
                }

            mvc
                .get("/post/api/v1/adm/posts/deleted") {
                    param("kw", uniqueTitle)
                    param("page", "1")
                    param("pageSize", "30")
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.content.length()") { value(0) }
                }

            // 테스트 메서드 트랜잭션의 1차 캐시를 비워 native hard delete 결과를 반영한다.
            entityManager.clear()

            mvc
                .get("/post/api/v1/posts/${post.id}")
                .andExpect {
                    status { isNotFound() }
                    jsonPath("$.resultCode") { value("404-1") }
                }
        }
    }

    private fun setPostCounterAttr(
        postId: Long,
        attrName: String,
        fkColumn: String,
        value: Int,
    ) {
        val existingAttrId =
            jdbcTemplate
                .query(
                    "select id from post_attr where subject_id = ? and name = ?",
                    { rs, _ -> rs.getLong(1) },
                    postId,
                    attrName,
                ).firstOrNull()

        val attrId =
            if (existingAttrId != null) {
                jdbcTemplate.update(
                    "update post_attr set int_value = ? where id = ?",
                    value,
                    existingAttrId,
                )
                existingAttrId
            } else {
                jdbcTemplate.queryForObject(
                    """
                    insert into post_attr (id, subject_id, name, int_value)
                    values (
                      nextval(
                        coalesce(
                          pg_get_serial_sequence('post_attr', 'id'),
                          'public.post_attr_seq'
                        )::regclass
                      ),
                      ?,
                      ?,
                      ?
                    )
                    returning id
                    """.trimIndent(),
                    Long::class.java,
                    postId,
                    attrName,
                    value,
                )!!
            }

        jdbcTemplate.update(
            "update post set $fkColumn = ? where id = ?",
            attrId,
            postId,
        )
    }

    @Test
    @org.junit.jupiter.api.DisplayName("상세 조회(공개·슬러그·관리자·임시초안)는 null uploaded_file_id 환경에서도 object_key 단일 배치 조인으로 유효한 imageMetadata만 반환한다")
    @WithUserDetails("admin@test.com")
    fun `상세 조회는 null uploaded_file_id 환경에서도 object_key 단일 배치 조인으로 imageMetadata와 썸네일 메타데이터를 반환한다`() {
        val admin = actorApplicationService.findByEmail("admin@test.com").getOrThrow()
        val nonce = System.nanoTime()
        val bodyKey = "posts/2026/12/body-$nonce.png"
        val thumbKey = "posts/2026/12/thumb-$nonce.webp"
        val deletedKey = "posts/2026/12/deleted-$nonce.png"
        val softDeletedKey = "posts/2026/12/soft-deleted-$nonce.png"
        val zeroWidthKey = "posts/2026/12/zero-width-$nonce.png"
        jdbcTemplate.update(
            """
            insert into uploaded_file (id, created_at, modified_at, object_key, bucket, owner_type, purpose, status, content_type, file_size, width, height, thumb_hash, deleted_at)
            values
              (nextval('uploaded_file_seq'), CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ?, 'test-bucket', 'POST', 'POST_IMAGE', 'ACTIVE', 'image/png', 1200, 1280, 720, 'bodyThumbHash123', NULL),
              (nextval('uploaded_file_seq'), CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ?, 'test-bucket', 'POST', 'POST_IMAGE', 'TEMP', 'image/webp', 800, 800, 800, 'thumbThumbHash456', NULL),
              (nextval('uploaded_file_seq'), CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ?, 'test-bucket', 'POST', 'POST_IMAGE', 'DELETED', 'image/png', 500, 640, 480, 'deletedHash', NULL),
              (nextval('uploaded_file_seq'), CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ?, 'test-bucket', 'POST', 'POST_IMAGE', 'ACTIVE', 'image/png', 500, 640, 480, 'softDeletedHash', CURRENT_TIMESTAMP),
              (nextval('uploaded_file_seq'), CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ?, 'test-bucket', 'POST', 'POST_IMAGE', 'ACTIVE', 'image/png', 500, 0, 480, 'zeroWidthHash', NULL)
            """.trimIndent(),
            bodyKey,
            thumbKey,
            deletedKey,
            softDeletedKey,
            zeroWidthKey,
        )

        val post =
            writePost(
                author = admin,
                title = "이미지 메타데이터 상세 조회 테스트 $nonce",
                content =
                    """
                    ![본문 이미지](/post/api/v1/images/$bodyKey)
                    ![삭제 상태](/post/api/v1/images/$deletedKey)
                    ![soft delete](/post/api/v1/images/$softDeletedKey)
                    ![무효 크기](/post/api/v1/images/$zeroWidthKey)
                    """.trimIndent(),
                published = true,
                listed = true,
            )
        jdbcTemplate.update(
            "update post set thumbnail = ? where id = ?",
            "/post/api/v1/images/$thumbKey?x=50&y=50",
            post.id,
        )
        jdbcTemplate.update(
            "update post_image_references set uploaded_file_id = null where post_id = ?",
            post.id,
        )
        entityManager.clear()
        cacheManager.getCache(PostQueryCacheNames.DETAIL_PUBLIC_META)?.evict(post.id)
        cacheManager.getCache(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT)?.evict(post.id)

        val bodyPath = "/post/api/v1/images/$bodyKey"
        val thumbPath = "/post/api/v1/images/$thumbKey"
        val deletedPath = "/post/api/v1/images/$deletedKey"
        val softDeletedPath = "/post/api/v1/images/$softDeletedKey"
        val zeroWidthPath = "/post/api/v1/images/$zeroWidthKey"

        try {
            // Cold load + Redis Cache hit on public detail endpoint
            repeat(2) {
                mvc
                    .get("/post/api/v1/posts/${post.id}") {
                        accept = MediaType.APPLICATION_JSON
                        with(
                            org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors
                                .anonymous(),
                        )
                    }.andExpect {
                        status { isOk() }
                        jsonPath("$.imageMetadata['$bodyPath'].width") { value(1280) }
                        jsonPath("$.imageMetadata['$bodyPath'].height") { value(720) }
                        jsonPath("$.imageMetadata['$bodyPath'].thumbHash") { value("bodyThumbHash123") }
                        jsonPath("$.imageMetadata['$thumbPath'].width") { value(800) }
                        jsonPath("$.imageMetadata['$thumbPath'].height") { value(800) }
                        jsonPath("$.imageMetadata['$thumbPath'].thumbHash") { value("thumbThumbHash456") }
                        jsonPath("$.imageMetadata['$deletedPath']") { doesNotExist() }
                        jsonPath("$.imageMetadata['$softDeletedPath']") { doesNotExist() }
                        jsonPath("$.imageMetadata['$zeroWidthPath']") { doesNotExist() }
                    }
            }

            val cachedSnapshot =
                cacheManager
                    .getCache(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT)
                    ?.get(post.id, PublicPostDetailSnapshotCacheDto::class.java)
            assertThat(cachedSnapshot).isNotNull
            assertThat(cachedSnapshot!!.imageMetadata.keys).containsExactly(bodyPath, thumbPath)

            mvc
                .get("/post/api/v1/posts/slug/${post.slug}") {
                    accept = MediaType.APPLICATION_JSON
                    with(
                        org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors
                            .anonymous(),
                    )
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.imageMetadata['$bodyPath'].width") { value(1280) }
                    jsonPath("$.imageMetadata['$thumbPath'].width") { value(800) }
                }

            mvc
                .get("/post/api/v1/adm/posts/${post.id}") {
                    accept = MediaType.APPLICATION_JSON
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.imageMetadata['$bodyPath'].width") { value(1280) }
                    jsonPath("$.imageMetadata['$thumbPath'].height") { value(800) }
                    jsonPath("$.imageMetadata['$deletedPath']") { doesNotExist() }
                }

            val createdTempBody =
                mvc
                    .post("/post/api/v1/posts/temp") {
                        accept = MediaType.APPLICATION_JSON
                    }.andExpect {
                        status { isCreated() }
                    }.andReturn()
                    .response
                    .contentAsString
            val tempId = JsonPath.read<Number>(createdTempBody, "$.data.id").toLong()
            mvc
                .put("/post/api/v1/posts/temp/$tempId") {
                    contentType = MediaType.APPLICATION_JSON
                    content =
                        """
                        {
                          "title": "임시초안 이미지 메타",
                          "content": "![임시]($bodyPath)",
                          "thumbnail": "$thumbPath?x=20&y=40",
                          "summaryMode": "AUTO"
                        }
                        """.trimIndent()
                }.andExpect {
                    status { isOk() }
                }

            mvc
                .get("/post/api/v1/posts/temp") {
                    accept = MediaType.APPLICATION_JSON
                }.andExpect {
                    status { isOk() }
                    jsonPath("$.data.imageMetadata['$bodyPath'].width") { value(1280) }
                    jsonPath("$.data.imageMetadata['$thumbPath'].width") { value(800) }
                }
        } finally {
            cacheManager.getCache(PostQueryCacheNames.DETAIL_PUBLIC_META)?.evict(post.id)
            cacheManager.getCache(PostQueryCacheNames.DETAIL_PUBLIC_SNAPSHOT)?.evict(post.id)
            post.slug?.let { cacheManager.getCache(PostQueryCacheNames.SLUG_RESOLVE)?.evict(it) }
        }
    }
}
