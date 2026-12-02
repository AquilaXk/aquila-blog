package com.back.boundedContexts.post.dto

import java.time.Instant

/**
 * 참조 구현: TryGhost/Ghost (MIT) & payloadcms/payload (MIT) — 공개 경량 Sitemap 엔트리 DTO
 */
data class PublicSitemapPostItemDto(
    val id: Long,
    val createdAt: Instant,
    val modifiedAt: Instant,
    val publishedAt: Instant? = null,
    val slug: String? = null,
)

data class PublicSitemapPostsResBody(
    val items: List<PublicSitemapPostItemDto> = emptyList(),
    val hasNext: Boolean = false,
    val nextCursor: String? = null,
)
