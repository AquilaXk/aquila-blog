package com.back.boundedContexts.post.dto

import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.member.domain.shared.memberMixin.MemberProfileWorkspaceContent
import com.back.boundedContexts.post.adapter.web.PostPublicReadEtagSeedBuilder
import com.back.boundedContexts.post.adapter.web.PostWriteResultDto
import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.model.PostSummarySource
import com.back.global.app.AppConfig
import com.back.standard.util.Ut
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.BeforeAll
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import tools.jackson.module.kotlin.jacksonObjectMapper
import java.time.Instant

@DisplayName("PostContentMetricsExtractor 및 PostWithContentDto 메타 확장 단위 테스트")
class PostContentMetricsExtractorTest {
    companion object {
        @JvmStatic
        @BeforeAll
        fun setUpSupport() {
            Ut.JSON.objectMapper = jacksonObjectMapper()
            AppConfig(
                siteBackUrl = "https://api.example.com",
                siteFrontUrl = "https://example.com",
            )
        }
    }

    @BeforeEach
    fun clearCaches() {
        PostContentMetricsExtractor.clearCache()
        PostMetaExtractor.clearCache()
    }

    @Test
    @DisplayName("빈 본문은 단어 수 0과 읽기 시간 0을 반환한다")
    fun returnsZeroForEmptyContent() {
        val empty = PostContentMetricsExtractor.extract("", null)
        val blank = PostContentMetricsExtractor.extract("   \n\t  ", "   ")
        val frontmatterOnly =
            PostContentMetricsExtractor.extract(
                """
                ---
                tags: [kotlin, spring]
                category: [backend]
                ---
                   
                """.trimIndent(),
            )

        assertThat(empty).isEqualTo(PostContentMetricsExtractor.ContentMetrics(0, 0))
        assertThat(blank).isEqualTo(PostContentMetricsExtractor.ContentMetrics(0, 0))
        assertThat(frontmatterOnly).isEqualTo(PostContentMetricsExtractor.ContentMetrics(0, 0))
    }

    @Test
    @DisplayName("프론트매터와 선두 메타데이터 라인은 단어 수와 읽기 시간 계산에서 제외한다")
    fun excludesLeadingFrontmatterAndMetadataHeaderLines() {
        val withFrontmatter =
            PostContentMetricsExtractor.extract(
                """
                ---
                tags: [kotlin, spring, cache]
                category: [architecture]
                summary: 이 요약은 본문 단어 수에 들어가지 않는다
                ---

                첫번째 두번째 세번째 네번째
                """.trimIndent(),
            )
        val withHeaderBlock =
            PostContentMetricsExtractor.extract(
                """
                tags: [kotlin]
                category: [backend]

                hello world blog post
                """.trimIndent(),
            )

        assertThat(withFrontmatter.wordCount).isEqualTo(4)
        assertThat(withFrontmatter.readingMinutes).isEqualTo(1)
        assertThat(withHeaderBlock.wordCount).isEqualTo(4)
        assertThat(withHeaderBlock.readingMinutes).isEqualTo(1)
    }

    @Test
    @DisplayName("닫히지 않은 시작 구분선은 본문을 전부 삼키지 않고 단어를 정상 집계한다")
    fun doesNotSwallowBodyWhenOpeningFenceIsUnclosed() {
        val metrics =
            PostContentMetricsExtractor.extract(
                """
                ---
                첫 문단 본문 다섯 단어
                """.trimIndent(),
            )

        assertThat(metrics.wordCount).isEqualTo(6)
        assertThat(metrics.readingMinutes).isEqualTo(1)
    }

    @Test
    @DisplayName("분당 500자 올림 계산과 공백·HTML 폴백·서로게이트 이모지를 정확히 처리한다")
    fun calculatesReadingMinutesAndHtmlFallbackWithSurrogates() {
        // 공백 제외 501자 -> ceil(501 / 500) = 2분
        val twoMinutesText = "가".repeat(500) + " 나"
        val twoMinutes = PostContentMetricsExtractor.extract(twoMinutesText)
        assertThat(twoMinutes.wordCount).isEqualTo(2)
        assertThat(twoMinutes.readingMinutes).isEqualTo(2)

        // 마크다운 본문이 비어 있고 contentHtml만 있으면 HTML 태그를 제거하고 텍스트만 집계한다
        val htmlFallback =
            PostContentMetricsExtractor.extract(
                content = "   ",
                contentHtml = "<p>Hello <strong>world</strong>!</p><!-- comment --><unclosed",
            )
        assertThat(htmlFallback.wordCount).isEqualTo(2)
        assertThat(htmlFallback.readingMinutes).isEqualTo(1)

        // UTF-16 서로게이트 쌍 이모지(🚀)는 코드포인트 1자로 집계한다
        val surrogateMetrics = PostContentMetricsExtractor.extract("🚀 ".repeat(500))
        assertThat(surrogateMetrics.wordCount).isEqualTo(500)
        assertThat(surrogateMetrics.readingMinutes).isEqualTo(1)
    }

    @Test
    @DisplayName("메타데이터만 있는 content로 HTML 폴백 시 캐시 키가 contentHtml 변경을 구분한다")
    fun separatesCacheKeysWhenMetadataOnlyContentFallsBackToHtml() {
        val metadataOnly = "tags: kotlin\n"
        val first = PostContentMetricsExtractor.extract(metadataOnly, "<p>alpha beta</p>")
        val second = PostContentMetricsExtractor.extract(metadataOnly, "<p>alpha beta gamma delta epsilon</p>")

        assertThat(first.wordCount).isEqualTo(2)
        assertThat(second.wordCount).isEqualTo(5)
    }

    @Test
    @DisplayName("PostWithContentDto·캐시 DTO·ETag 시드에 tags·category·wordCount·readingMinutes가 일관되게 반영된다")
    fun enrichesPostWithContentDtoCacheDtosAndWeakEtag() {
        val now = Instant.parse("2026-12-01T00:00:00Z")
        val author =
            Member(id = 7L, username = "writer", nickname = "작성자", apiKey = "k").apply {
                createdAt = now
                modifiedAt = now
                setProfileWorkspacePublishedContent(MemberProfileWorkspaceContent())
            }
        val post =
            Post(
                id = 101L,
                author = author,
                title = "상세 메트릭 테스트",
                content =
                    """
                    tags: [Kotlin, PGroonga]
                    category: [Backend, Search]

                    ${"단어 ".repeat(120)}
                    """.trimIndent(),
                published = true,
                listed = true,
            ).apply {
                createdAt = now
                modifiedAt = now
                publishedAt = now
            }

        val dto = PostWithContentDto(post)
        assertThat(dto.tags).containsExactly("Kotlin", "PGroonga")
        assertThat(dto.category).containsExactly("Backend", "Search")
        assertThat(dto.wordCount).isEqualTo(120)
        assertThat(dto.readingMinutes).isEqualTo(1)

        val metaDto = PublicPostDetailMetaCacheDto.from(post)
        val mergedDto = metaDto.merge(PublicPostDetailContentCacheDto.from(post))
        assertThat(mergedDto.tags).isEqualTo(dto.tags)
        assertThat(mergedDto.category).isEqualTo(dto.category)
        assertThat(mergedDto.wordCount).isEqualTo(dto.wordCount)
        assertThat(mergedDto.readingMinutes).isEqualTo(dto.readingMinutes)

        val snapshotDto = PublicPostDetailSnapshotCacheDto.from(dto).toPostWithContentDto()
        assertThat(snapshotDto.tags).isEqualTo(dto.tags)
        assertThat(snapshotDto.category).isEqualTo(dto.category)
        assertThat(snapshotDto.wordCount).isEqualTo(dto.wordCount)
        assertThat(snapshotDto.readingMinutes).isEqualTo(dto.readingMinutes)

        val etagBuilder = PostPublicReadEtagSeedBuilder()
        val baseEtag = etagBuilder.buildPostDetailWeakEtag(dto)
        assertThat(etagBuilder.buildPostDetailWeakEtag(dto.copy(wordCount = 999))).isNotEqualTo(baseEtag)
        assertThat(etagBuilder.buildPostDetailWeakEtag(dto.copy(readingMinutes = 9))).isNotEqualTo(baseEtag)
        assertThat(etagBuilder.buildPostDetailWeakEtag(dto.copy(tags = listOf("Other")))).isNotEqualTo(baseEtag)
        assertThat(etagBuilder.buildPostDetailWeakEtag(dto.copy(category = listOf("Infra")))).isNotEqualTo(baseEtag)
    }

    @Test
    @DisplayName("스캔 상한 초과 본문·유니코드 공백·HTML 태그 전용·DTO 기본 생성자를 정확히 처리한다")
    fun handlesOversizedUnicodeWhitespaceHtmlOnlyAndDtoDefaults() {
        val oversizedBase = "a".repeat(PostContentMetricsExtractor.MAX_SCAN_CHARS + 16)
        val oversizedOther = "a".repeat(PostContentMetricsExtractor.MAX_SCAN_CHARS + 32)
        val firstOversized = PostContentMetricsExtractor.extract(oversizedBase)
        val secondOversized = PostContentMetricsExtractor.extract(oversizedOther)
        assertThat(firstOversized.wordCount).isEqualTo(1)
        assertThat(secondOversized.wordCount).isEqualTo(1)

        val unicodeSpaced = PostContentMetricsExtractor.extract("안녕\u3000세계")
        assertThat(unicodeSpaced.wordCount).isEqualTo(2)

        val unicodeHtmlFallback = PostContentMetricsExtractor.extract("", "<p>안녕 🚀\u3000세계</p>")
        assertThat(unicodeHtmlFallback.wordCount).isEqualTo(3)
        assertThat(unicodeHtmlFallback.readingMinutes).isEqualTo(1)

        val tagsOnlyHtml = PostContentMetricsExtractor.extract("   ", "<div>  <span>\u3000</span> </div>")
        assertThat(tagsOnlyHtml).isEqualTo(PostContentMetricsExtractor.ContentMetrics(0, 0))

        val now = Instant.parse("2026-12-01T00:00:00Z")
        val emptySeriesCache = CachedPublicPostSeries()
        val archiveItem =
            PublicSeriesArchiveItemDto(
                id = 1L,
                title = "제목",
                seriesOrder = null,
                createdAt = now,
                modifiedAt = now,
            )
        val archiveGroup =
            PublicSeriesArchiveGroupDto(
                seriesName = "Series",
                postCount = 1,
                latestUpdatedAt = now,
            )
        val emptyArchiveList = PublicSeriesArchiveListResBody()
        val partialFacets = PublicSearchFacetsResBody(totalPosts = 2L)
        val writeResult =
            PostWriteResultDto(
                id = 1L,
                title = "제목",
                version = 0L,
                published = true,
                listed = true,
                summary = "요약",
                summarySource = PostSummarySource.EXTRACTED,
                scheduledAt = null,
                seriesName = null,
                seriesOrder = null,
                canonicalUrl = null,
            )

        assertThat(emptySeriesCache.items).isEmpty()
        assertThat(archiveItem.publishedAt).isNull()
        assertThat(archiveItem.summary).isEmpty()
        assertThat(archiveGroup.tags).isEmpty()
        assertThat(archiveGroup.items).isEmpty()
        assertThat(emptyArchiveList.totalPostCount).isZero()
        assertThat(partialFacets.tags).isEmpty()
        assertThat(partialFacets.totalPosts).isEqualTo(2L)
        assertThat(writeResult.publishedAt).isNull()
    }
}
