package com.back.boundedContexts.post.dto

import java.time.Instant

data class PublicSeriesPostItemDto(
    val id: Long,
    val title: String,
    val seriesOrder: Int?,
    val createdAt: Instant,
    val publishedAt: Instant? = null,
    val slug: String? = null,
)

data class PublicPostSeriesResBody(
    val seriesName: String?,
    val items: List<PublicSeriesPostItemDto>,
)

data class CachedPublicPostSeries(
    val items: List<PublicSeriesPostItemDto> = emptyList(),
)

data class PublicSeriesArchiveRowProjection(
    val id: Long,
    val seriesName: String,
    val seriesOrder: Int?,
    val title: String,
    val summary: String,
    val createdAt: Instant,
    val modifiedAt: Instant,
    val publishedAt: Instant?,
    val slug: String? = null,
)

data class PublicSeriesArchiveItemDto(
    val id: Long,
    val title: String,
    val summary: String = "",
    val seriesOrder: Int?,
    val createdAt: Instant,
    val modifiedAt: Instant,
    val publishedAt: Instant? = null,
    val slug: String? = null,
)

data class PublicSeriesArchiveGroupDto(
    val seriesName: String,
    val postCount: Int,
    val latestUpdatedAt: Instant,
    val tags: List<String> = emptyList(),
    val items: List<PublicSeriesArchiveItemDto> = emptyList(),
)

data class PublicSeriesArchiveListResBody(
    val series: List<PublicSeriesArchiveGroupDto> = emptyList(),
    val totalSeriesCount: Int = 0,
    val totalPostCount: Int = 0,
)
