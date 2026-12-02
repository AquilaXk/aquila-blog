package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.post.application.port.input.PostPublicReadQueryUseCase
import com.back.boundedContexts.post.dto.AdjacentPostsDto
import com.back.boundedContexts.post.dto.CursorFeedPageDto
import com.back.boundedContexts.post.dto.FeedPostDto
import com.back.boundedContexts.post.dto.PostDto
import com.back.boundedContexts.post.dto.PostWithContentDto
import com.back.boundedContexts.post.dto.PublicPostBacklinksResBody
import com.back.boundedContexts.post.dto.PublicPostSeriesResBody
import com.back.boundedContexts.post.dto.PublicPostsBootstrapDto
import com.back.boundedContexts.post.dto.PublicSearchFacetsResBody
import com.back.boundedContexts.post.dto.PublicSeriesArchiveListResBody
import com.back.boundedContexts.post.dto.PublicSitemapPostsResBody
import com.back.boundedContexts.post.dto.PublicWikilinkCatalogResBody
import com.back.boundedContexts.post.dto.TagCountDto
import com.back.standard.dto.page.PageDto
import com.back.standard.dto.post.type1.PostSearchSortType1
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatCode
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import java.time.Instant

@DisplayName("PostReadPrewarmService 테스트")
class PostReadPrewarmServiceTest {
    @Test
    @DisplayName("모든 prewarm step이 실패하면 예외를 던진다")
    fun throwWhenAllPrewarmStepsFail() {
        // given
        val useCase =
            FakePostPublicReadQueryUseCase(
                failFeedByCursor = true,
                failTagCounts = true,
                failDetail = true,
                failExploreByCursor = true,
            )
        val sut = PostReadPrewarmService(postPublicReadQueryUseCase = useCase, pageSize = 30, maxTagWarmups = 3)

        // when & then
        assertThatThrownBy {
            sut.prewarm(postId = 101L, tags = listOf("kotlin"), warmDetail = true)
        }.isInstanceOf(IllegalStateException::class.java)
            .hasMessageContaining("post_read_prewarm_all_failed")
    }

    @Test
    @DisplayName("일부 prewarm step이 성공하면 예외를 던지지 않는다")
    fun completeWhenAnyPrewarmStepSucceeds() {
        // given
        val useCase =
            FakePostPublicReadQueryUseCase(
                failFeedByCursor = false,
                failTagCounts = true,
                failDetail = true,
                failExploreByCursor = true,
            )
        val sut = PostReadPrewarmService(postPublicReadQueryUseCase = useCase, pageSize = 30, maxTagWarmups = 3)

        // when & then
        assertThatCode {
            sut.prewarm(postId = 102L, tags = listOf("kotlin"), warmDetail = true)
        }.doesNotThrowAnyException()
        assertThat(useCase.exploreCallCount).isZero()
    }

    private class FakePostPublicReadQueryUseCase(
        private val failFeedByCursor: Boolean = false,
        private val failTagCounts: Boolean = false,
        private val failDetail: Boolean = false,
        private val failExploreByCursor: Boolean = false,
    ) : PostPublicReadQueryUseCase {
        var exploreCallCount: Int = 0
            private set

        override fun getPublicFeed(
            page: Int,
            pageSize: Int,
            sort: PostSearchSortType1,
        ): PageDto<FeedPostDto> = PageDto()

        override fun getPublicFeedByCursor(
            cursor: String?,
            pageSize: Int,
            sort: PostSearchSortType1,
        ): CursorFeedPageDto {
            if (failFeedByCursor) throw IllegalStateException("feed fail")
            return CursorFeedPageDto(content = emptyList(), pageSize = pageSize, hasNext = false)
        }

        override fun getPublicExplore(
            page: Int,
            pageSize: Int,
            kw: String,
            tag: String,
            sort: PostSearchSortType1,
        ): PageDto<FeedPostDto> {
            exploreCallCount++
            return PageDto()
        }

        override fun getPublicExploreByCursor(
            cursor: String?,
            pageSize: Int,
            tag: String,
            sort: PostSearchSortType1,
        ): CursorFeedPageDto {
            if (failExploreByCursor) throw IllegalStateException("explore by cursor fail")
            return CursorFeedPageDto(content = emptyList(), pageSize = pageSize, hasNext = false)
        }

        override fun getPublicSearch(
            page: Int,
            pageSize: Int,
            kw: String,
            sort: PostSearchSortType1,
        ): PageDto<FeedPostDto> = PageDto()

        override fun getPublicSearch(
            page: Int,
            pageSize: Int,
            kw: String,
            tag: String,
            series: String,
            sort: PostSearchSortType1,
        ): PageDto<FeedPostDto> = PageDto()

        override fun getPublicSearchFacets(
            kw: String,
            tag: String,
            series: String,
        ): PublicSearchFacetsResBody = PublicSearchFacetsResBody()

        override fun getPublicPostDetail(id: Long): PostWithContentDto {
            if (failDetail) throw IllegalStateException("detail fail")
            return PostWithContentDto(
                id = id,
                createdAt = Instant.EPOCH,
                modifiedAt = Instant.EPOCH,
                authorId = 1L,
                authorName = "author",
                authorProfileImageUrl = "",
                title = "title",
                content = "content",
                contentHtml = null,
                version = 0L,
                published = true,
                listed = true,
                likesCount = 0,
                hitCount = 0,
            )
        }

        override fun getPublicRelatedByAuthor(
            authorId: Long,
            excludePostId: Long?,
            limit: Int,
        ): List<FeedPostDto> = emptyList()

        override fun getPublicTagCounts(): List<TagCountDto> {
            if (failTagCounts) throw IllegalStateException("tag fail")
            return emptyList()
        }

        override fun getPublicBootstrap(
            tag: String,
            pageSize: Int,
            sort: PostSearchSortType1,
        ): PublicPostsBootstrapDto {
            if (failFeedByCursor && failTagCounts) throw IllegalStateException("bootstrap fail")
            return PublicPostsBootstrapDto(
                feed = CursorFeedPageDto(content = emptyList(), pageSize = pageSize, hasNext = false),
                tags = emptyList(),
            )
        }

        override fun getPublicSitemap(limit: Int): PublicSitemapPostsResBody = PublicSitemapPostsResBody(emptyList())

        override fun getPublicSitemap(
            limit: Int,
            cursor: String?,
        ): PublicSitemapPostsResBody = PublicSitemapPostsResBody(emptyList())

        override fun getAdjacentPosts(id: Long): AdjacentPostsDto = AdjacentPostsDto()

        override fun getPublicItems(
            page: Int,
            pageSize: Int,
            kw: String,
            sort: PostSearchSortType1,
        ): PageDto<PostDto> = PageDto()

        override fun getPublicWikilinkCatalog(): PublicWikilinkCatalogResBody = PublicWikilinkCatalogResBody()

        override fun getPublicBacklinks(id: Long): PublicPostBacklinksResBody = PublicPostBacklinksResBody()

        override fun getPostSeries(id: Long): PublicPostSeriesResBody = PublicPostSeriesResBody(null, emptyList())

        override fun getPublicSeriesArchive(): PublicSeriesArchiveListResBody = PublicSeriesArchiveListResBody()

        override fun resolvePublicPostSlug(rawSlug: String): com.back.boundedContexts.post.dto.PostSlugResolution =
            com.back.boundedContexts.post.dto.PostSlugResolution.NotFound
    }
}
