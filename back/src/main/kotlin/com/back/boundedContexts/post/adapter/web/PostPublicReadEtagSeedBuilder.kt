package com.back.boundedContexts.post.adapter.web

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
import com.back.global.util.Utf8ChunkDigest
import com.back.standard.dto.page.PageDto
import com.back.standard.dto.post.type1.PostSearchSortType1
import org.springframework.stereotype.Component
import java.time.Instant

@Component
class PostPublicReadEtagSeedBuilder {
    fun buildFeedPageWeakEtag(
        source: String,
        page: Int,
        pageSize: Int,
        sort: PostSearchSortType1,
        kw: String = "",
        tag: String = "",
        data: PageDto<FeedPostDto>,
    ): String {
        val writer = Utf8ChunkDigest.newWeakEtagWriter()
        writeFeedPageSeed(writer, source, page, pageSize, sort, kw, tag, data)
        return writer.finishWeakEtag()
    }

    fun buildSearchPageWeakEtag(
        source: String,
        page: Int,
        pageSize: Int,
        sort: PostSearchSortType1,
        kw: String = "",
        tag: String = "",
        series: String = "",
        data: PageDto<FeedPostDto>,
    ): String {
        val writer = Utf8ChunkDigest.newWeakEtagWriter()
        writeFeedPageSeed(writer, source, page, pageSize, sort, kw, tag, data)
        val trimmedSeries = series.trim()
        if (trimmedSeries.isNotEmpty()) {
            writer.appendAscii("|series=").appendLengthPrefixedUtf8(trimmedSeries)
        }
        return writer.finishWeakEtag()
    }

    fun buildSearchFacetsWeakEtag(
        kw: String,
        tag: String,
        series: String,
        data: PublicSearchFacetsResBody,
    ): String {
        val writer = Utf8ChunkDigest.newWeakEtagWriter()
        writer.appendAscii("search-facets|kw=").appendTrimmedUtf8(kw)
        writer.appendAscii("|tag=").appendTrimmedUtf8(tag)
        writer.appendAscii("|series=").appendTrimmedUtf8(series)
        writer.appendAscii("|total=").appendLong(data.totalPosts)
        writer.appendAscii("|tags=").appendInt(data.tags.size)
        for (item in data.tags) {
            writer.appendChar('|').appendLengthPrefixedUtf8(item.tag)
            writer.appendChar(':').appendInt(item.count)
        }
        writer.appendAscii("|seriesList=").appendInt(data.series.size)
        for (item in data.series) {
            writer.appendChar('|').appendLengthPrefixedUtf8(item.seriesName)
            writer.appendChar(':').appendLong(item.count)
        }
        return writer.finishWeakEtag()
    }

    fun buildPostDtoPageWeakEtag(
        source: String,
        page: Int,
        pageSize: Int,
        sort: PostSearchSortType1,
        kw: String,
        data: PageDto<PostDto>,
    ): String {
        val writer = Utf8ChunkDigest.newWeakEtagWriter()
        writer.appendUtf8(source)
        writer.appendAscii("|page=").appendInt(page)
        writer.appendAscii("|size=").appendInt(pageSize)
        writer.appendAscii("|sort=").appendAscii(sort.name)
        writer.appendAscii("|kw=").appendTrimmedUtf8(kw)
        writer.appendAscii("|total=").appendLong(data.pageable.totalElements)
        writer.appendAscii("|pages=").appendLong(data.pageable.totalPages.toLong())
        writer.appendAscii("|items=")
        for (index in data.content.indices) {
            if (index > 0) writer.appendChar('|')
            val post = data.content[index]
            writer.appendLong(post.id)
            writer.appendChar(':')
            writer.appendLong(toEpochMillis(post.modifiedAt))
            writer.appendChar(':')
            writer.appendLong(post.version)
            writer.appendChar(':')
            writer.appendInt(post.likesCount)
            writer.appendChar(':')
            writer.appendInt(post.hitCount)
            writer.appendAscii(":content=")
            writer.appendNullableLengthPrefixedUtf8(post.title)
            writer.appendChar(',')
            writer.appendNullableLengthPrefixedUtf8(post.thumbnail)
            writer.appendChar(',')
            writer.appendNullableLengthPrefixedUtf8(post.summary)
            writer.appendChar(',')
            writer.appendNullableLengthPrefixedUtf8(post.summarySource.name)
            writer.appendAscii(":author=")
            writer.appendDecimalLengthPrefixedLong(post.authorId)
            writer.appendChar(',')
            writer.appendLengthPrefixedUtf8(post.authorName)
            writer.appendChar(',')
            writer.appendLengthPrefixedUtf8(post.authorUsername)
            writer.appendChar(',')
            writer.appendLengthPrefixedUtf8(post.authorProfileImgUrl)
            writer.appendAscii(":createdAt=")
            writer.appendLong(toEpochMillis(post.createdAt))
            writer.appendAscii(":publishedAt=")
            writer.appendLong(post.publishedAt?.let(::toEpochMillis) ?: -1L)
            writer.appendAscii(":published=")
            writer.appendBoolean(post.published)
            writer.appendAscii(":listed=")
            writer.appendBoolean(post.listed)
            writer.appendAscii(":tags=")
            writeLengthPrefixedStringList(writer, post.tags)
            writer.appendAscii(":category=")
            writeLengthPrefixedStringList(writer, post.category)
        }
        return writer.finishWeakEtag()
    }

    fun buildCursorFeedWeakEtag(
        source: String,
        pageSize: Int,
        sort: PostSearchSortType1,
        cursor: String?,
        tag: String = "",
        data: CursorFeedPageDto,
    ): String {
        val writer = Utf8ChunkDigest.newWeakEtagWriter()
        writeCursorFeedSeed(writer, source, pageSize, sort, cursor, tag, data)
        return writer.finishWeakEtag()
    }

    fun buildTagsWeakEtag(tags: List<TagCountDto>): String {
        val writer = Utf8ChunkDigest.newWeakEtagWriter()
        writeTagsSeed(writer, tags)
        return writer.finishWeakEtag()
    }

    fun buildRelatedAuthorWeakEtag(
        authorId: Long,
        excludePostId: Long?,
        limit: Int,
        posts: List<FeedPostDto>,
    ): String {
        val writer = Utf8ChunkDigest.newWeakEtagWriter()
        writer.appendAscii("related-author|authorId=").appendLong(authorId)
        writer.appendAscii("|excludePostId=").appendLong(excludePostId ?: 0L)
        writer.appendAscii("|limit=").appendInt(limit)
        writer.appendAscii("|items=")
        writeFeedItemsToken(writer, posts)
        return writer.finishWeakEtag()
    }

    fun buildAdjacentWeakEtag(
        id: Long,
        data: AdjacentPostsDto,
    ): String {
        val writer = Utf8ChunkDigest.newWeakEtagWriter()
        writer.appendAscii("adjacent|id=").appendLong(id)
        writer.appendAscii("|prev=")
        writeFeedItemsToken(writer, listOfNotNull(data.previousPost))
        writer.appendAscii("|next=")
        writeFeedItemsToken(writer, listOfNotNull(data.nextPost))
        return writer.finishWeakEtag()
    }

    fun buildWikilinkCatalogWeakEtag(data: PublicWikilinkCatalogResBody): String {
        val writer = Utf8ChunkDigest.newWeakEtagWriter()
        writer.appendAscii("wikilink-catalog|count=").appendInt(data.items.size)
        for (item in data.items) {
            writer.appendChar('|').appendLong(item.id)
            writer.appendChar(':').appendLong(toEpochMillis(item.createdAt))
            writer.appendChar(':').appendLengthPrefixedUtf8(item.title)
        }
        return writer.finishWeakEtag()
    }

    fun buildBacklinksWeakEtag(
        id: Long,
        data: PublicPostBacklinksResBody,
    ): String {
        val writer = Utf8ChunkDigest.newWeakEtagWriter()
        writer.appendAscii("backlinks|id=").appendLong(id)
        writer.appendAscii("|count=").appendInt(data.items.size)
        for (item in data.items) {
            writer.appendChar('|').appendLong(item.id)
            writer.appendChar(':').appendLong(toEpochMillis(item.modifiedAt))
            writer.appendChar(':').appendLengthPrefixedUtf8(item.title)
            writer.appendChar(':').appendLengthPrefixedUtf8(item.summary)
        }
        return writer.finishWeakEtag()
    }

    fun buildSeriesWeakEtag(
        id: Long,
        data: PublicPostSeriesResBody,
    ): String {
        val writer = Utf8ChunkDigest.newWeakEtagWriter()
        writer.appendAscii("series|id=").appendLong(id)
        writer.appendAscii("|name=").appendLengthPrefixedUtf8(data.seriesName.orEmpty())
        writer.appendAscii("|count=").appendInt(data.items.size)
        for (item in data.items) {
            writer.appendChar('|').appendLong(item.id)
            writer.appendChar(':').appendInt(item.seriesOrder ?: -1)
            writer.appendChar(':').appendLong(toEpochMillis(item.createdAt))
            writer.appendChar(':').appendLong(item.publishedAt?.let(::toEpochMillis) ?: -1L)
            writer.appendChar(':').appendLengthPrefixedUtf8(item.title)
        }
        return writer.finishWeakEtag()
    }

    fun buildSeriesArchiveWeakEtag(data: PublicSeriesArchiveListResBody): String {
        val writer = Utf8ChunkDigest.newWeakEtagWriter()
        writer.appendAscii("series-archive|seriesCount=").appendInt(data.totalSeriesCount)
        writer.appendAscii("|postCount=").appendInt(data.totalPostCount)
        for (group in data.series) {
            writer.appendChar('|').appendLengthPrefixedUtf8(group.seriesName)
            writer.appendChar(':').appendInt(group.postCount)
            writer.appendChar(':').appendLong(toEpochMillis(group.latestUpdatedAt))
            writeLengthPrefixedStringList(writer, group.tags)
            for (item in group.items) {
                writer.appendChar(',').appendLong(item.id)
                writer.appendChar(':').appendInt(item.seriesOrder ?: -1)
                writer.appendChar(':').appendLong(toEpochMillis(item.modifiedAt))
                writer.appendChar(':').appendLong(item.publishedAt?.let(::toEpochMillis) ?: -1L)
                writer.appendChar(':').appendLengthPrefixedUtf8(item.title)
                writer.appendChar(':').appendLengthPrefixedUtf8(item.summary)
            }
        }
        return writer.finishWeakEtag()
    }

    fun buildPostDetailWeakEtag(detail: PostWithContentDto): String {
        val writer = Utf8ChunkDigest.newWeakEtagWriter()
        writer.appendAscii("detail|id=").appendLong(detail.id)
        writer.appendAscii("|ver=").appendLong(detail.version)
        writer.appendAscii("|created=").appendLong(toEpochMillis(detail.createdAt))
        writer.appendAscii("|modified=").appendLong(toEpochMillis(detail.modifiedAt))
        writer.appendAscii("|publishedAt=").appendLong(detail.publishedAt?.let(::toEpochMillis) ?: -1L)
        writer.appendAscii("|published=").appendBoolean(detail.published)
        writer.appendAscii("|listed=").appendBoolean(detail.listed)
        writer.appendAscii("|tempDraft=").appendBoolean(detail.tempDraft)
        writer.appendAscii("|likes=").appendInt(detail.likesCount)
        writer.appendAscii("|hit=").appendInt(detail.hitCount)
        writer.appendAscii("|title=").appendLengthPrefixedUtf8(detail.title)
        writer.appendAscii("|content=").appendLengthPrefixedUtf8(detail.content)
        writer.appendAscii("|html=").appendNullableLengthPrefixedUtf8(detail.contentHtml)
        writer.appendAscii("|summary=").appendLengthPrefixedUtf8(detail.summary)
        writer.appendAscii("|summarySource=").appendLengthPrefixedUtf8(detail.summarySource.name)
        writer.appendAscii("|htmlHash=").appendNullableLengthPrefixedUtf8(detail.contentHtmlHash)
        writer.appendAscii("|policy=").appendNullableLengthPrefixedUtf8(detail.contentHtmlSanitizerPolicyVersion)
        writer.appendAscii("|trust=").appendLengthPrefixedUtf8(detail.contentHtmlTrustState.name)
        writer.appendAscii("|thumb=").appendNullableLengthPrefixedUtf8(detail.thumbnail)
        writer.appendAscii("|author=").appendLong(detail.authorId)
        writer.appendChar(',').appendLengthPrefixedUtf8(detail.authorName)
        writer.appendChar(',').appendLengthPrefixedUtf8(detail.authorUsername)
        writer.appendChar(',').appendLengthPrefixedUtf8(detail.authorProfileImageUrl)
        writer.appendChar(',').appendLengthPrefixedUtf8(detail.authorProfileImageDirectUrl)
        writer.appendAscii("|scheduledAt=").appendLong(detail.scheduledAt?.let(::toEpochMillis) ?: -1L)
        writer.appendAscii("|series=").appendNullableLengthPrefixedUtf8(detail.seriesName)
        writer.appendChar(':').appendInt(detail.seriesOrder ?: -1)
        writer.appendAscii("|canonical=").appendNullableLengthPrefixedUtf8(detail.canonicalUrl)
        writer.appendAscii("|tags=")
        writeLengthPrefixedStringList(writer, detail.tags)
        writer.appendAscii("|category=")
        writeLengthPrefixedStringList(writer, detail.category)
        writer
            .appendAscii("|metrics=")
            .appendInt(detail.wordCount)
            .appendChar(':')
            .appendInt(detail.readingMinutes)
        return writer.finishWeakEtag()
    }

    fun buildBootstrapWeakEtag(
        pageSize: Int,
        sort: PostSearchSortType1,
        tag: String,
        data: PublicPostsBootstrapDto,
    ): String {
        val writer = Utf8ChunkDigest.newWeakEtagWriter()
        writeCursorFeedSeed(
            writer = writer,
            source = if (tag.isBlank()) "bootstrap-feed-cursor" else "bootstrap-explore-cursor",
            pageSize = pageSize,
            sort = sort,
            cursor = null,
            tag = tag,
            data = data.feed,
        )
        writer.appendAscii("|tags=")
        writeTagsSeed(writer, data.tags)
        return writer.finishWeakEtag()
    }

    fun buildSitemapWeakEtag(
        limit: Int,
        data: PublicSitemapPostsResBody,
    ): String = buildSitemapWeakEtag(limit = limit, cursor = null, data = data)

    fun buildSitemapWeakEtag(
        limit: Int,
        cursor: String?,
        data: PublicSitemapPostsResBody,
    ): String {
        val writer = Utf8ChunkDigest.newWeakEtagWriter()
        writer.appendAscii("sitemap|limit=").appendInt(limit)
        writer.appendAscii("|cursor=").appendTrimmedUtf8(cursor.orEmpty())
        writer.appendAscii("|hasNext=").appendBoolean(data.hasNext)
        writer.appendAscii("|items=")
        for (index in data.items.indices) {
            if (index > 0) writer.appendChar('|')
            val item = data.items[index]
            writer.appendLong(item.id)
            writer.appendChar(':')
            writer.appendLong(toEpochMillis(item.createdAt))
            writer.appendChar(':')
            writer.appendLong(toEpochMillis(item.modifiedAt))
            writer.appendChar(':')
            writer.appendLong(item.publishedAt?.let(::toEpochMillis) ?: -1L)
        }
        return writer.finishWeakEtag()
    }

    fun buildFeedPageEtagSeed(
        source: String,
        page: Int,
        pageSize: Int,
        sort: PostSearchSortType1,
        kw: String = "",
        tag: String = "",
        data: PageDto<FeedPostDto>,
    ): String {
        val itemsToken = buildFeedItemsToken(data.content)
        return buildString {
            append(source)
            append("|page=")
            append(page)
            append("|size=")
            append(pageSize)
            append("|sort=")
            append(sort.name)
            append("|kw=")
            append(kw.trim())
            append("|tag=")
            append(tag.trim())
            append("|total=")
            append(data.pageable.totalElements)
            append("|pages=")
            append(data.pageable.totalPages)
            append("|items=")
            append(itemsToken)
        }
    }

    fun buildCursorFeedEtagSeed(
        source: String,
        pageSize: Int,
        sort: PostSearchSortType1,
        cursor: String?,
        tag: String = "",
        data: CursorFeedPageDto,
    ): String {
        val itemsToken = buildFeedItemsToken(data.content)
        return buildString {
            append(source)
            append("|size=")
            append(pageSize)
            append("|sort=")
            append(sort.name)
            append("|cursor=")
            append(cursor?.trim().orEmpty())
            append("|tag=")
            append(tag.trim())
            append("|hasNext=")
            append(data.hasNext)
            append("|nextCursor=")
            append(data.nextCursor.orEmpty())
            append("|items=")
            append(itemsToken)
        }
    }

    fun buildTagsEtagSeed(tags: List<TagCountDto>): String = tags.joinToString(separator = "|") { "${it.tag}:${it.count}" }

    fun buildRelatedAuthorEtagSeed(
        authorId: Long,
        excludePostId: Long?,
        limit: Int,
        posts: List<FeedPostDto>,
    ): String {
        val itemsToken = buildFeedItemsToken(posts)
        return buildString {
            append("related-author")
            append("|authorId=")
            append(authorId)
            append("|excludePostId=")
            append(excludePostId ?: 0L)
            append("|limit=")
            append(limit)
            append("|items=")
            append(itemsToken)
        }
    }

    fun buildAdjacentEtagSeed(
        id: Long,
        data: AdjacentPostsDto,
    ): String {
        val prevToken = buildFeedItemsToken(listOfNotNull(data.previousPost))
        val nextToken = buildFeedItemsToken(listOfNotNull(data.nextPost))
        return "adjacent|id=$id|prev=$prevToken|next=$nextToken"
    }

    fun buildBootstrapEtagSeed(
        pageSize: Int,
        sort: PostSearchSortType1,
        tag: String,
        data: PublicPostsBootstrapDto,
    ): String {
        val feedSeed =
            buildCursorFeedEtagSeed(
                source = if (tag.isBlank()) "bootstrap-feed-cursor" else "bootstrap-explore-cursor",
                pageSize = pageSize,
                sort = sort,
                cursor = null,
                tag = tag,
                data = data.feed,
            )
        val tagSeed = buildTagsEtagSeed(data.tags)
        return "$feedSeed|tags=$tagSeed"
    }

    private fun buildFeedItemsToken(posts: List<FeedPostDto>): String =
        posts.joinToString(separator = "|") {
            "${it.id}:${toEpochMillis(it.modifiedAt)}:${it.likesCount}:${it.hitCount}:" +
                "content=${buildNullableLengthPrefixedToken(it.title, it.thumbnail, it.summary, it.summarySource.name)}:" +
                "author=${
                    buildLengthPrefixedToken(
                        it.authorId.toString(),
                        it.authorName,
                        it.authorUsername,
                        it.authorProfileImgUrl,
                    )
                }:" +
                "createdAt=${toEpochMillis(it.createdAt)}:" +
                "publishedAt=${it.publishedAt?.let(::toEpochMillis) ?: -1L}:" +
                "published=${it.published}:" +
                "listed=${it.listed}:" +
                "tags=${buildStringListToken(it.tags)}:" +
                "category=${buildStringListToken(it.category)}"
        }

    private fun buildStringListToken(items: List<String>): String =
        if (items.isEmpty()) {
            "0:"
        } else {
            buildString {
                append(items.size).append(':')
                for (index in items.indices) {
                    if (index > 0) append(',')
                    val item = items[index]
                    append(item.length).append(':').append(item)
                }
            }
        }

    private fun buildLengthPrefixedToken(vararg parts: String): String =
        parts.joinToString(separator = ",") { part ->
            "${part.length}:$part"
        }

    private fun buildNullableLengthPrefixedToken(vararg parts: String?): String =
        parts.joinToString(separator = ",") { part ->
            if (part == null) "null" else "${part.length}:$part"
        }

    private fun toEpochMillis(instant: Instant): Long = instant.toEpochMilli()

    private fun writeFeedPageSeed(
        writer: Utf8ChunkDigest.WeakEtagDigestWriter,
        source: String,
        page: Int,
        pageSize: Int,
        sort: PostSearchSortType1,
        kw: String,
        tag: String,
        data: PageDto<FeedPostDto>,
    ) {
        writer.appendUtf8(source)
        writer.appendAscii("|page=").appendInt(page)
        writer.appendAscii("|size=").appendInt(pageSize)
        writer.appendAscii("|sort=").appendAscii(sort.name)
        writer.appendAscii("|kw=").appendTrimmedUtf8(kw)
        writer.appendAscii("|tag=").appendTrimmedUtf8(tag)
        writer.appendAscii("|total=").appendLong(data.pageable.totalElements)
        writer.appendAscii("|pages=").appendLong(data.pageable.totalPages.toLong())
        writer.appendAscii("|items=")
        writeFeedItemsToken(writer, data.content)
    }

    private fun writeCursorFeedSeed(
        writer: Utf8ChunkDigest.WeakEtagDigestWriter,
        source: String,
        pageSize: Int,
        sort: PostSearchSortType1,
        cursor: String?,
        tag: String,
        data: CursorFeedPageDto,
    ) {
        writer.appendUtf8(source)
        writer.appendAscii("|size=").appendInt(pageSize)
        writer.appendAscii("|sort=").appendAscii(sort.name)
        writer.appendAscii("|cursor=")
        if (cursor != null) writer.appendTrimmedUtf8(cursor)
        writer.appendAscii("|tag=").appendTrimmedUtf8(tag)
        writer.appendAscii("|hasNext=").appendBoolean(data.hasNext)
        writer.appendAscii("|nextCursor=")
        data.nextCursor?.let { writer.appendUtf8(it) }
        writer.appendAscii("|items=")
        writeFeedItemsToken(writer, data.content)
    }

    private fun writeTagsSeed(
        writer: Utf8ChunkDigest.WeakEtagDigestWriter,
        tags: List<TagCountDto>,
    ) {
        for (index in tags.indices) {
            if (index > 0) writer.appendChar('|')
            val item = tags[index]
            writer.appendUtf8(item.tag)
            writer.appendChar(':')
            writer.appendInt(item.count)
        }
    }

    private fun writeFeedItemsToken(
        writer: Utf8ChunkDigest.WeakEtagDigestWriter,
        posts: List<FeedPostDto>,
    ) {
        for (index in posts.indices) {
            if (index > 0) writer.appendChar('|')
            val post = posts[index]
            writer.appendLong(post.id)
            writer.appendChar(':')
            writer.appendLong(toEpochMillis(post.modifiedAt))
            writer.appendChar(':')
            writer.appendInt(post.likesCount)
            writer.appendChar(':')
            writer.appendInt(post.hitCount)
            writer.appendAscii(":content=")
            writer.appendNullableLengthPrefixedUtf8(post.title)
            writer.appendChar(',')
            writer.appendNullableLengthPrefixedUtf8(post.thumbnail)
            writer.appendChar(',')
            writer.appendNullableLengthPrefixedUtf8(post.summary)
            writer.appendChar(',')
            writer.appendNullableLengthPrefixedUtf8(post.summarySource.name)
            writer.appendAscii(":author=")
            writer.appendDecimalLengthPrefixedLong(post.authorId)
            writer.appendChar(',')
            writer.appendLengthPrefixedUtf8(post.authorName)
            writer.appendChar(',')
            writer.appendLengthPrefixedUtf8(post.authorUsername)
            writer.appendChar(',')
            writer.appendLengthPrefixedUtf8(post.authorProfileImgUrl)
            writer.appendAscii(":createdAt=")
            writer.appendLong(toEpochMillis(post.createdAt))
            writer.appendAscii(":publishedAt=")
            writer.appendLong(post.publishedAt?.let(::toEpochMillis) ?: -1L)
            writer.appendAscii(":published=")
            writer.appendBoolean(post.published)
            writer.appendAscii(":listed=")
            writer.appendBoolean(post.listed)
            writer.appendAscii(":tags=")
            writeLengthPrefixedStringList(writer, post.tags)
            writer.appendAscii(":category=")
            writeLengthPrefixedStringList(writer, post.category)
            if (!post.highlightSnippet.isNullOrEmpty()) {
                writer.appendAscii(":snippet=").appendLengthPrefixedUtf8(post.highlightSnippet)
            }
        }
    }

    private fun writeLengthPrefixedStringList(
        writer: Utf8ChunkDigest.WeakEtagDigestWriter,
        items: List<String>,
    ) {
        writer.appendInt(items.size)
        writer.appendChar(':')
        for (index in items.indices) {
            if (index > 0) writer.appendChar(',')
            writer.appendLengthPrefixedUtf8(items[index])
        }
    }
}
