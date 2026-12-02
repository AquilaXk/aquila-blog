package com.back.boundedContexts.post.dto

import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.member.domain.shared.memberMixin.MemberProfileWorkspaceContent
import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.model.PostSummarySource
import com.back.global.app.AppConfig
import com.back.standard.util.Ut
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeAll
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import tools.jackson.databind.DeserializationFeature
import tools.jackson.module.kotlin.jacksonObjectMapper
import java.time.Instant

@DisplayName("게시글 작성자 DTO 매핑")
class PostAuthorDtoMappingTest {
    companion object {
        @JvmStatic
        @BeforeAll
        fun initAppConfig() {
            Ut.JSON.objectMapper = jacksonObjectMapper()
            AppConfig(
                siteBackUrl = "https://api.example.com",
                siteFrontUrl = "https://example.com",
            )
        }
    }

    @Test
    @DisplayName("feed DTO는 authorName에 login_id 대신 nickname을 사용하고 slug를 매핑한다")
    fun mapsFeedAuthorNameAndSlug() {
        val post =
            postByAuthor(username = "aquila-login", nickname = "아퀼라").apply {
                slug = "author-mapping"
            }

        val dto = FeedPostDto.from(post)

        assertThat(dto.authorName).isEqualTo("아퀼라")
        assertThat(dto.slug).isEqualTo("author-mapping")
        assertThat(dto.summary).isEqualTo("저장된 canonical 요약")
        assertThat(dto.summarySource).isEqualTo(PostSummarySource.EXTRACTED)
    }

    @Test
    @DisplayName("feed DTO는 핵심 필드 매핑 실패를 가짜 행으로 변환하지 않는다")
    fun doesNotCreateDummyFeedRowWhenCoreMappingFails() {
        val post = postByAuthor(username = "aquila-login", nickname = "아퀼라")
        val uninitializedPost =
            Post(
                id = post.id,
                author = post.author,
                title = post.title,
                content = post.content,
                published = post.published,
                listed = post.listed,
            )

        assertThatThrownBy { FeedPostDto.from(uninitializedPost) }
            .isInstanceOf(UninitializedPropertyAccessException::class.java)
    }

    @Test
    @DisplayName("feed DTO는 미리보기와 메타데이터 실패만 보조 필드로 제한한다")
    fun keepsPreviewAndMetaFailuresInAuxiliaryFields() {
        val post = postByAuthor(username = "aquila-login", nickname = "아퀼라")
        val failureTypes = mutableListOf<FeedPostDtoMappingFailureType>()
        setContentFieldToNull(post)

        val dto =
            FeedPostDto.from(post) { _, failureType, _ ->
                failureTypes += failureType
            }

        assertThat(dto.authorName).isEqualTo("아퀼라")
        assertThat(dto.summary).isEqualTo("저장된 canonical 요약")
        assertThat(dto.thumbnail).isNull()
        assertThat(dto.tags).isEmpty()
        assertThat(dto.category).isEmpty()
        assertThat(failureTypes).containsExactly(
            FeedPostDtoMappingFailureType.META,
            FeedPostDtoMappingFailureType.PREVIEW,
        )
    }

    @Test
    @DisplayName("detail DTO는 authorName에 login_id 대신 nickname을 사용하고 slug를 매핑한다")
    fun mapsDetailAuthorNameAndSlug() {
        val post =
            postByAuthor(username = "aquila-login", nickname = "아퀼라").apply {
                slug = "detail-mapping"
            }

        val dto = PostWithContentDto(post)

        assertThat(dto.authorName).isEqualTo("아퀼라")
        assertThat(dto.slug).isEqualTo("detail-mapping")
        assertThat(dto.summary).isEqualTo("저장된 canonical 요약")
    }

    @Test
    @DisplayName("detail DTO 및 공개 상세 캐시 DTO는 명시 썸네일과 본문 추출 썸네일을 보존한다")
    fun mapsAndPreservesDetailThumbnailAcrossCacheDtos() {
        val markdownThumbnailPost =
            postByAuthor(username = "aquila-login", nickname = "아퀼라").apply {
                content = "본문 앞단\n\n![대표 이미지](https://cdn.example.com/posts/10/cover.webp)\n\n본문 뒷단"
            }

        val extractedDetail = PostWithContentDto(markdownThumbnailPost)
        val mergedFromMetaAndContent =
            PublicPostDetailMetaCacheDto
                .from(markdownThumbnailPost)
                .merge(PublicPostDetailContentCacheDto.from(markdownThumbnailPost))
        val restoredFromSnapshot =
            PublicPostDetailSnapshotCacheDto
                .from(extractedDetail)
                .toPostWithContentDto()

        assertThat(extractedDetail.thumbnail).isEqualTo("https://cdn.example.com/posts/10/cover.webp")
        assertThat(mergedFromMetaAndContent.thumbnail).isEqualTo("https://cdn.example.com/posts/10/cover.webp")
        assertThat(restoredFromSnapshot.thumbnail).isEqualTo("https://cdn.example.com/posts/10/cover.webp")

        val explicitThumbnailPost =
            postByAuthor(username = "aquila-login", nickname = "아퀼라").apply {
                thumbnail = "https://cdn.example.com/posts/10/explicit.webp"
                content = "![본문 이미지](https://cdn.example.com/posts/10/cover.webp)"
            }

        assertThat(PostWithContentDto(explicitThumbnailPost).thumbnail)
            .isEqualTo("https://cdn.example.com/posts/10/explicit.webp")
        assertThat(PublicPostDetailMetaCacheDto.from(explicitThumbnailPost).thumbnail)
            .isEqualTo("https://cdn.example.com/posts/10/explicit.webp")
    }

    @Test
    @DisplayName("action log DTO는 canonical summary 원문을 제거하고 비공개 글의 slug도 제거한다")
    fun removesCanonicalSummaryFromEventLogDto() {
        val eventLogDto =
            PostDto(
                id = 1L,
                createdAt = Instant.EPOCH,
                modifiedAt = Instant.EPOCH,
                authorId = 2L,
                authorName = "작성자",
                authorProfileImgUrl = "",
                title = "제목 원문",
                summary = "요약 원문",
                version = 0L,
                published = true,
                listed = true,
                likesCount = 0,
                hitCount = 0,
                slug = "public-slug",
            ).forEventLog()

        assertThat(eventLogDto.title).isEmpty()
        assertThat(eventLogDto.summary).isEmpty()
        assertThat(eventLogDto.slug).isEqualTo("public-slug")

        val privateEventLogDto =
            PostDto(
                id = 2L,
                createdAt = Instant.EPOCH,
                modifiedAt = Instant.EPOCH,
                authorId = 2L,
                authorName = "작성자",
                authorProfileImgUrl = "",
                title = "비밀 제목",
                summary = "비밀 요약",
                version = 0L,
                published = false,
                listed = false,
                likesCount = 0,
                hitCount = 0,
                slug = "secret-slug",
            ).forEventLog()

        assertThat(privateEventLogDto.title).isEmpty()
        assertThat(privateEventLogDto.summary).isEmpty()
        assertThat(privateEventLogDto.slug).isNull()
    }

    @Test
    @DisplayName("Wave 3 호환: FeedPostDto/PostDto/PostWithContentDto는 레거시 authorUsername 및 slug 생략 JSON을 무시하고 역직렬화한다")
    fun deserializesFeedAndPostDtosWithLegacyFieldsWhenOmittedSlug() {
        val mapper = jacksonObjectMapper()
        val feedJson =
            """
            {
              "id": 1,
              "createdAt": "2026-01-01T00:00:00Z",
              "modifiedAt": "2026-01-01T00:01:00Z",
              "authorId": 2,
              "authorName": "작성자",
              "authorUsername": "legacy-author",
              "authorProfileImgUrl": "",
              "title": "제목",
              "summary": "요약",
              "summarySource": "EXTRACTED",
              "tags": ["kotlin"],
              "category": ["backend"],
              "published": true,
              "listed": true,
              "likesCount": 3,
              "hitCount": 10
            }
            """.trimIndent()
        val postJson =
            """
            {
              "id": 1,
              "createdAt": "2026-01-01T00:00:00Z",
              "modifiedAt": "2026-01-01T00:01:00Z",
              "authorId": 2,
              "authorName": "작성자",
              "authorUsername": "legacy-author",
              "authorProfileImgUrl": "",
              "title": "제목",
              "summary": "요약",
              "version": 0,
              "published": true,
              "listed": true,
              "likesCount": 3,
              "hitCount": 10
            }
            """.trimIndent()
        val detailJson =
            """
            {
              "id": 1,
              "createdAt": "2026-01-01T00:00:00Z",
              "modifiedAt": "2026-01-01T00:01:00Z",
              "authorId": 2,
              "authorName": "작성자",
              "authorUsername": "legacy-author",
              "authorProfileImageUrl": "",
              "authorProfileImageDirectUrl": "https://legacy.example.com/profile.webp",
              "title": "제목",
              "content": "본문",
              "contentHtml": null,
              "version": 0,
              "published": true,
              "listed": true,
              "likesCount": 3,
              "hitCount": 10
            }
            """.trimIndent()

        val feedDto =
            mapper
                .readerFor(FeedPostDto::class.java)
                .with(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
                .readValue<FeedPostDto>(feedJson)
        val postDto =
            mapper
                .readerFor(PostDto::class.java)
                .with(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
                .readValue<PostDto>(postJson)
        val detailDto =
            mapper
                .readerFor(PostWithContentDto::class.java)
                .with(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
                .readValue<PostWithContentDto>(detailJson)

        assertThat(feedDto.authorName).isEqualTo("작성자")
        assertThat(feedDto.slug).isNull()
        assertThat(postDto.authorName).isEqualTo("작성자")
        assertThat(postDto.slug).isNull()
        assertThat(detailDto.authorName).isEqualTo("작성자")
        assertThat(detailDto.slug).isNull()
    }

    @Test
    @DisplayName("Wave 3 호환: PublicPostDetailMetaCacheDto와 PublicPostDetailSnapshotCacheDto는 알 수 없는 JSON 필드를 무시한다")
    fun publicPostDetailCacheDtosIgnoreUnknownProperties() {
        val mapper = jacksonObjectMapper()
        val metaJson =
            """
            {
              "id": 10,
              "authorId": 1,
              "authorName": "작성자",
              "authorUsername": "legacy-author",
              "authorProfileImageDirectUrl": "https://legacy.example.com/profile.webp",
              "title": "제목",
              "retiredLegacyField": "old-meta-value"
            }
            """.trimIndent()
        val snapshotJson =
            """
            {
              "id": 10,
              "authorId": 1,
              "authorName": "작성자",
              "authorUsername": "legacy-author",
              "authorProfileImageDirectUrl": "https://legacy.example.com/profile.webp",
              "title": "제목",
              "content": "본문",
              "retiredLegacyField": "old-snapshot-value"
            }
            """.trimIndent()

        val meta =
            mapper
                .readerFor(PublicPostDetailMetaCacheDto::class.java)
                .with(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
                .readValue<PublicPostDetailMetaCacheDto>(metaJson)
        val snapshot =
            mapper
                .readerFor(PublicPostDetailSnapshotCacheDto::class.java)
                .with(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
                .readValue<PublicPostDetailSnapshotCacheDto>(snapshotJson)

        assertThat(meta.id).isEqualTo(10L)
        assertThat(meta.slug).isNull()
        assertThat(meta.imageMetadata).isEmpty()
        assertThat(snapshot.id).isEqualTo(10L)
        assertThat(snapshot.slug).isNull()
        assertThat(snapshot.imageMetadata).isEmpty()
    }

    @Test
    @DisplayName("Wave 4 호환: PostWithContentDto·캐시 DTO·PostImageMetadataDto는 imageMetadata 직렬화/역직렬화 및 알 수 없는 필드를 안전하게 처리한다")
    fun `image metadata serializes cleanly and ignores unknown legacy fields`() {
        val mapper = jacksonObjectMapper()
        val post = postByAuthor("aquila", "필자")
        val metadata =
            linkedMapOf(
                "/post/api/v1/images/posts/2026/12/a.webp" to
                    PostImageMetadataDto(width = 1600, height = 900, thumbHash = "1QcSHQRnh493V4dIh4eXh1h4kJ8"),
                "/post/api/v1/images/posts/2026/12/b.avif" to
                    PostImageMetadataDto(width = 640, height = 480, thumbHash = null),
            )
        val cachedMeta = PublicPostDetailMetaCacheDto.from(post, metadata)
        val mergedDetail =
            cachedMeta.merge(PublicPostDetailContentCacheDto.from(post))
        assertThat(mergedDetail.imageMetadata).isEqualTo(metadata)

        val snapshot = PublicPostDetailSnapshotCacheDto.from(mergedDetail)
        assertThat(snapshot.toPostWithContentDto().imageMetadata).isEqualTo(metadata)

        val snapshotJson = mapper.writeValueAsString(snapshot)
        val restoredSnapshot = mapper.readValue(snapshotJson, PublicPostDetailSnapshotCacheDto::class.java)
        assertThat(restoredSnapshot.imageMetadata).isEqualTo(metadata)

        val unknownEntryJson =
            """
            {
              "width": 320,
              "height": 240,
              "thumbHash": "abc123",
              "futureBlurHashField": true
            }
            """.trimIndent()
        val parsedEntry =
            mapper
                .readerFor(PostImageMetadataDto::class.java)
                .with(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
                .readValue<PostImageMetadataDto>(unknownEntryJson)
        assertThat(parsedEntry).isEqualTo(PostImageMetadataDto(width = 320, height = 240, thumbHash = "abc123"))

        val omittedThumbHashJson =
            """
            {
              "width": 640,
              "height": 480
            }
            """.trimIndent()
        val parsedWithoutThumbHash =
            mapper
                .readerFor(PostImageMetadataDto::class.java)
                .with(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
                .readValue<PostImageMetadataDto>(omittedThumbHashJson)
        assertThat(parsedWithoutThumbHash).isEqualTo(PostImageMetadataDto(width = 640, height = 480, thumbHash = null))

        val detailWithLegacyNullMetadataJson =
            """
            {
              "id": 10,
              "createdAt": "2026-01-02T00:00:00Z",
              "modifiedAt": "2026-01-02T00:01:00Z",
              "authorId": 1,
              "authorName": "필자",
              "authorProfileImageUrl": "/images/default-avatar.png",
              "title": "제목",
              "content": "본문",
              "contentHtml": "<p>본문</p>",
              "version": 1,
              "published": true,
              "listed": true,
              "likesCount": 0,
              "hitCount": 0
            }
            """.trimIndent()
        val restoredDetail =
            mapper
                .readerFor(PostWithContentDto::class.java)
                .with(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
                .readValue<PostWithContentDto>(detailWithLegacyNullMetadataJson)
        assertThat(restoredDetail.imageMetadata).isEmpty()
    }

    private fun postByAuthor(
        username: String,
        nickname: String,
    ): Post {
        val author =
            Member(
                id = 1L,
                username = username,
                password = null,
                nickname = nickname,
                email = null,
            ).apply {
                createdAt = Instant.parse("2026-01-01T00:00:00Z")
                modifiedAt = Instant.parse("2026-01-01T00:01:00Z")
                setProfileWorkspacePublishedContent(MemberProfileWorkspaceContent())
            }
        return Post(
            id = 10L,
            author = author,
            title = "작성자 매핑",
            content = "본문",
            published = true,
            listed = true,
            summaryText = "저장된 canonical 요약",
            summarySource = PostSummarySource.EXTRACTED,
        ).apply {
            createdAt = Instant.parse("2026-01-02T00:00:00Z")
            modifiedAt = Instant.parse("2026-01-02T00:01:00Z")
        }
    }

    private fun setContentFieldToNull(post: Post) {
        Post::class.java
            .getDeclaredField("content")
            .apply { isAccessible = true }
            .set(post, null)
    }
}
