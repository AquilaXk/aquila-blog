package com.back.boundedContexts.post.application.service

import com.back.boundedContexts.post.dto.PublicSeriesArchiveGroupDto
import com.back.boundedContexts.post.dto.PublicSeriesArchiveItemDto
import com.back.boundedContexts.post.dto.PublicSeriesArchiveListResBody
import com.back.boundedContexts.post.dto.PublicSeriesArchiveRowProjection

/**
 * 공개 시리즈 아카이브 목록을 시리즈 단위로 그룹화하고 정렬·대표 태그를 조합한다.
 */
internal class PostPublicSeriesArchiveAssembler {
    fun assemble(
        rows: List<PublicSeriesArchiveRowProjection>,
        tagsByPostId: Map<Long, List<String>>,
    ): PublicSeriesArchiveListResBody {
        if (rows.isEmpty()) {
            return PublicSeriesArchiveListResBody()
        }
        val groupedRows = LinkedHashMap<String, MutableList<PublicSeriesArchiveRowProjection>>()
        for (row in rows) {
            val normalizedName = row.seriesName.trim()
            if (normalizedName.isEmpty()) continue
            groupedRows.getOrPut(normalizedName) { ArrayList() }.add(row)
        }
        val groups =
            groupedRows.entries
                .map { (seriesName, seriesRows) ->
                    buildSeriesArchiveGroup(seriesName, seriesRows, tagsByPostId)
                }.sortedWith(
                    compareByDescending<PublicSeriesArchiveGroupDto> { it.latestUpdatedAt }
                        .thenByDescending { it.postCount }
                        .thenBy { it.seriesName.lowercase() }
                        .thenBy { it.seriesName },
                )
        return PublicSeriesArchiveListResBody(
            series = groups,
            totalSeriesCount = groups.size,
            totalPostCount = rows.size,
        )
    }

    private fun buildSeriesArchiveGroup(
        seriesName: String,
        seriesRows: List<PublicSeriesArchiveRowProjection>,
        tagsByPostId: Map<Long, List<String>>,
    ): PublicSeriesArchiveGroupDto {
        val sortedRows =
            seriesRows.sortedWith(
                compareBy<PublicSeriesArchiveRowProjection, Int?>(nullsLast()) { it.seriesOrder }
                    .thenBy { it.createdAt }
                    .thenBy { it.id },
            )
        var latestUpdatedAt = sortedRows.first().modifiedAt
        val tagFrequency = HashMap<String, Pair<String, Int>>()
        val items =
            sortedRows.map { row ->
                val rowLatest = maxOf(row.modifiedAt, row.publishedAt ?: row.createdAt)
                if (rowLatest.isAfter(latestUpdatedAt)) {
                    latestUpdatedAt = rowLatest
                }
                val postTags = tagsByPostId[row.id].orEmpty()
                val seenPerPost = HashSet<String>()
                for (rawTag in postTags) {
                    val trimmed = rawTag.trim()
                    if (trimmed.isEmpty()) continue
                    val lower = trimmed.lowercase()
                    if (lower == PINNED_TAG_KEY || !seenPerPost.add(lower)) continue
                    val existing = tagFrequency[lower]
                    if (existing == null) {
                        tagFrequency[lower] = trimmed to 1
                    } else {
                        val bestDisplay = if (trimmed < existing.first) trimmed else existing.first
                        tagFrequency[lower] = bestDisplay to (existing.second + 1)
                    }
                }
                PublicSeriesArchiveItemDto(
                    id = row.id,
                    title = row.title,
                    summary = row.summary,
                    seriesOrder = row.seriesOrder,
                    createdAt = row.createdAt,
                    modifiedAt = row.modifiedAt,
                    publishedAt = row.publishedAt,
                    slug = row.slug,
                )
            }
        val topTags =
            tagFrequency.values
                .sortedWith(
                    compareByDescending<Pair<String, Int>> { it.second }
                        .thenBy { it.first.lowercase() }
                        .thenBy { it.first },
                ).take(MAX_SERIES_ARCHIVE_TAGS)
                .map { it.first }
        return PublicSeriesArchiveGroupDto(
            seriesName = seriesName,
            postCount = items.size,
            latestUpdatedAt = latestUpdatedAt,
            tags = topTags,
            items = items,
        )
    }

    companion object {
        private const val PINNED_TAG_KEY = "pinned"

        // 임의·조정 가능 값: 시리즈 아카이브 그룹별 대표 태그 최대 개수.
        private const val MAX_SERIES_ARCHIVE_TAGS = 12
    }
}
