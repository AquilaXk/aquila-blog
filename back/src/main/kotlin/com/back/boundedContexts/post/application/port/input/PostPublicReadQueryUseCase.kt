package com.back.boundedContexts.post.application.port.input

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

interface PostPublicReadQueryUseCase {
    fun getPublicFeed(
        page: Int,
        pageSize: Int,
        sort: PostSearchSortType1,
    ): PageDto<FeedPostDto>

    fun getPublicFeedByCursor(
        cursor: String?,
        pageSize: Int,
        sort: PostSearchSortType1,
    ): CursorFeedPageDto

    fun getPublicExplore(
        page: Int,
        pageSize: Int,
        kw: String,
        tag: String,
        sort: PostSearchSortType1,
    ): PageDto<FeedPostDto>

    fun getPublicExploreByCursor(
        cursor: String?,
        pageSize: Int,
        tag: String,
        sort: PostSearchSortType1,
    ): CursorFeedPageDto

    fun getPublicSearch(
        page: Int,
        pageSize: Int,
        kw: String,
        sort: PostSearchSortType1,
    ): PageDto<FeedPostDto>

    fun getPublicSearch(
        page: Int,
        pageSize: Int,
        kw: String,
        tag: String,
        series: String,
        sort: PostSearchSortType1,
    ): PageDto<FeedPostDto> = getPublicSearch(page, pageSize, kw, sort)

    fun getPublicSearchFacets(
        kw: String,
        tag: String,
        series: String,
    ): PublicSearchFacetsResBody = PublicSearchFacetsResBody()

    fun getPublicItems(
        page: Int,
        pageSize: Int,
        kw: String,
        sort: PostSearchSortType1,
    ): PageDto<PostDto>

    fun getPublicPostDetail(id: Long): PostWithContentDto

    fun getPublicRelatedByAuthor(
        authorId: Long,
        excludePostId: Long?,
        limit: Int,
    ): List<FeedPostDto>

    fun getPublicTagCounts(): List<TagCountDto>

    fun getPublicBootstrap(
        tag: String,
        pageSize: Int,
        sort: PostSearchSortType1,
    ): PublicPostsBootstrapDto

    fun getPublicSitemap(limit: Int): PublicSitemapPostsResBody

    fun getPublicSitemap(
        limit: Int,
        cursor: String?,
    ): PublicSitemapPostsResBody = getPublicSitemap(limit)

    fun getAdjacentPosts(id: Long): AdjacentPostsDto

    fun getPublicWikilinkCatalog(): PublicWikilinkCatalogResBody

    fun getPublicBacklinks(id: Long): PublicPostBacklinksResBody

    fun getPostSeries(id: Long): PublicPostSeriesResBody

    fun getPublicSeriesArchive(): PublicSeriesArchiveListResBody = PublicSeriesArchiveListResBody()
}
