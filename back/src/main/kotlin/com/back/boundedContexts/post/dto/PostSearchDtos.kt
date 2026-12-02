package com.back.boundedContexts.post.dto

data class PublicSeriesFacetCountDto(
    val seriesName: String,
    val count: Long,
)

data class PublicSearchFacetsResBody(
    val tags: List<TagCountDto> = emptyList(),
    val series: List<PublicSeriesFacetCountDto> = emptyList(),
    val totalPosts: Long = 0L,
)
