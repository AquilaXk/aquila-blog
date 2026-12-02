package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.post.domain.Post
import com.back.boundedContexts.post.dto.CursorFeedPageDto
import com.back.boundedContexts.post.dto.FeedPostDto
import com.back.boundedContexts.post.dto.FeedPostDtoMappingFailureType
import com.back.standard.dto.page.PageDto
import com.back.standard.dto.page.PagedResult
import com.back.standard.dto.post.type1.PostSearchSortType1
import io.micrometer.core.instrument.MeterRegistry
import org.slf4j.Logger

/**
 * 공개 피드·커서·작성자 연관·인접 글 목록의 [FeedPostDto] 변환과 실패 메트릭 집계를 담당한다.
 */
internal class PostPublicFeedDtoMapper(
    private val cursorCodec: PostPublicCursorCodec,
    private val meterRegistry: MeterRegistry?,
    private val logger: Logger,
) {
    fun toFeedPostDtoPage(
        postPage: PagedResult<Post>,
        snippetsByPostId: Map<Long, String>,
    ): PageDto<FeedPostDto> =
        PageDto(
            PagedResult(
                content =
                    postPage.content.mapNotNull { post ->
                        toFeedPostDto(post, snippetsByPostId[post.id])
                    },
                page = postPage.page,
                pageSize = postPage.pageSize,
                totalElements = postPage.totalElements,
            ),
        )

    fun toCursorFeedPageDto(
        rows: List<Post>,
        pageSize: Int,
        sort: PostSearchSortType1,
    ): CursorFeedPageDto {
        val safePageSize = pageSize.coerceAtLeast(1)
        if (rows.isEmpty()) {
            return CursorFeedPageDto(
                content = emptyList(),
                pageSize = safePageSize,
                hasNext = false,
                nextCursor = null,
            )
        }

        val cursorRows =
            rows.mapNotNull { post ->
                cursorCodec.toCursorPostRow(post, sort) { postId, exception ->
                    recordFeedPostDtoMappingFailure(postId, FeedPostDtoMappingFailureType.CORE, exception)
                }
            }
        if (cursorRows.isEmpty()) {
            return CursorFeedPageDto(
                content = emptyList(),
                pageSize = safePageSize,
                hasNext = false,
                nextCursor = null,
            )
        }

        val hasNext = cursorRows.size > safePageSize
        val currentRows = cursorRows.take(safePageSize)
        val content = currentRows.mapNotNull { row -> toFeedPostDto(row.post, null) }
        val nextCursor =
            if (hasNext) {
                val tail = currentRows.last()
                cursorCodec.encodeCursor(tail.sortValue, tail.post.id, sort)
            } else {
                null
            }

        return CursorFeedPageDto(
            content = content,
            pageSize = safePageSize,
            hasNext = hasNext,
            nextCursor = nextCursor,
        )
    }

    fun toFeedPostDto(
        post: Post,
        highlightSnippet: String?,
    ): FeedPostDto? =
        runCatching {
            val base = FeedPostDto.from(post, ::recordFeedPostDtoMappingFailure)
            if (highlightSnippet.isNullOrEmpty()) base else base.copy(highlightSnippet = highlightSnippet)
        }.getOrElse { exception ->
            recordFeedPostDtoMappingFailure(post.id, FeedPostDtoMappingFailureType.CORE, exception)
            null
        }

    private fun recordFeedPostDtoMappingFailure(
        postId: Long,
        failureType: FeedPostDtoMappingFailureType,
        exception: Throwable,
    ) {
        logger.warn(
            "post_feed_dto_mapping_failed postId={} failureType={} exception={}",
            postId,
            failureType.metricTag,
            exception::class.java.simpleName,
            exception,
        )
        meterRegistry
            ?.counter("post.feed.dto.mapping.failure", "failureType", failureType.metricTag)
            ?.increment()
    }
}
