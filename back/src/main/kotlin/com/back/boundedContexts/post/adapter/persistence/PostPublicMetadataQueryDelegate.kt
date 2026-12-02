package com.back.boundedContexts.post.adapter.persistence

import com.back.boundedContexts.post.dto.PublicBacklinkCandidateProjection
import com.back.boundedContexts.post.dto.PublicSeriesArchiveRowProjection
import com.back.boundedContexts.post.dto.PublicSeriesPostItemDto
import com.back.boundedContexts.post.dto.PublicSitemapPostItemDto
import com.back.boundedContexts.post.dto.PublicWikilinkCatalogItemDto
import com.back.boundedContexts.post.model.QPost.post
import com.querydsl.core.types.Expression
import com.querydsl.core.types.dsl.BooleanExpression
import com.querydsl.core.types.dsl.Expressions
import com.querydsl.jpa.impl.JPAQueryFactory
import jakarta.persistence.EntityManager
import java.time.Instant

/**
 * Sitemap, 위키링크 카탈로그, 역링크 후보, 시리즈 아카이브 등 공개 메타데이터 경량 프로젝션 쿼리 위임자.
 *
 * 참조 구현: TryGhost/Ghost (MIT) & payloadcms/payload (MIT) — Sitemap 경량 프로젝션 쿼리
 */
internal class PostPublicMetadataQueryDelegate(
    private val queryFactory: JPAQueryFactory,
) {
    fun findPublicSitemapItems(limit: Int): List<PublicSitemapPostItemDto> = findPublicSitemapItemsAfter(limit, cursorAfterId = null)

    fun findPublicSitemapItemsAfter(
        limit: Int,
        cursorAfterId: Long?,
    ): List<PublicSitemapPostItemDto> {
        val safeLimit = limit.coerceIn(1, MAX_PUBLIC_SITEMAP_FETCH_LIMIT)
        val query =
            queryFactory
                .select(
                    post.id,
                    post.createdAt,
                    post.modifiedAt,
                    post.publishedAt,
                    post.slug,
                ).from(post)
                .where(
                    post.deletedAt.isNull,
                    post.published.isTrue,
                    post.listed.isTrue,
                    post.isTempDraft.isFalse,
                )
        if (cursorAfterId != null && cursorAfterId > 0L) {
            query.where(post.id.lt(cursorAfterId))
        }
        return query
            .orderBy(post.id.desc())
            .limit(safeLimit.toLong())
            .fetch()
            .map { tuple ->
                val createdAt = tuple.get(post.createdAt)!!
                PublicSitemapPostItemDto(
                    id = tuple.get(post.id)!!,
                    createdAt = createdAt,
                    modifiedAt = tuple.get(post.modifiedAt)!!,
                    publishedAt = tuple.get(post.publishedAt) ?: createdAt,
                    slug = tuple.get(post.slug),
                )
            }
    }

    fun findPublicWikilinkCatalogItems(limit: Int): List<PublicWikilinkCatalogItemDto> {
        val safeLimit = limit.coerceIn(1, MAX_WIKILINK_CATALOG_LIMIT)
        return queryFactory
            .select(
                post.id,
                post.title,
                post.createdAt,
                post.slug,
            ).from(post)
            .where(
                post.deletedAt.isNull,
                post.published.isTrue,
                post.listed.isTrue,
                post.isTempDraft.isFalse,
            ).orderBy(post.createdAt.desc(), post.id.desc())
            .limit(safeLimit.toLong())
            .fetch()
            .map { tuple ->
                PublicWikilinkCatalogItemDto(
                    id = tuple.get(post.id)!!,
                    title = tuple.get(post.title)!!,
                    createdAt = tuple.get(post.createdAt)!!,
                    slug = tuple.get(post.slug),
                )
            }
    }

    fun findPublicBacklinkCandidates(
        targetPostId: Long,
        limit: Int,
    ): List<PublicBacklinkCandidateProjection> {
        if (targetPostId <= 0L || limit <= 0) return emptyList()
        val safeLimit = limit.coerceIn(1, MAX_BACKLINK_CANDIDATE_LIMIT)
        val pathToken = "/posts/$targetPostId"
        val primary = fetchPublicBacklinkCandidates(targetPostId, pathToken, safeLimit, includeWikilinkToken = true)
        if (primary.size < safeLimit) {
            return primary
        }
        val pathMatches = fetchPublicBacklinkCandidates(targetPostId, pathToken, safeLimit, includeWikilinkToken = false)
        if (pathMatches.isEmpty()) {
            return primary
        }
        val mergedById = LinkedHashMap<Long, PublicBacklinkCandidateProjection>(safeLimit)
        for (item in pathMatches) {
            mergedById[item.id] = item
        }
        for (item in primary) {
            if (mergedById.size >= safeLimit) break
            mergedById.putIfAbsent(item.id, item)
        }
        return mergedById.values
            .sortedWith(compareByDescending<PublicBacklinkCandidateProjection> { it.createdAt }.thenByDescending { it.id })
    }

    fun findPublicBacklinkCandidatesPage(
        targetPostId: Long,
        targetTitle: String,
        cursorCreatedAt: Instant?,
        cursorId: Long?,
        limit: Int,
        maxScanChars: Int,
    ): List<PublicBacklinkCandidateProjection> {
        if (targetPostId <= 0L || limit <= 0 || maxScanChars <= 0) return emptyList()
        val safeLimit = limit.coerceIn(1, MAX_BACKLINK_CANDIDATE_LIMIT)
        val clampedMaxScanChars = maxScanChars.coerceIn(1, MAX_BACKLINK_HARD_SCAN_CHARS)
        val sliceExpr = Expressions.stringTemplate("substring({0}, 1, $clampedMaxScanChars)", post.content)

        val tokenCondition = buildNarrowedBacklinkCondition(targetPostId, targetTitle)
        val query =
            queryFactory
                .select(
                    post.id,
                    post.title,
                    post.summaryText,
                    sliceExpr,
                    post.createdAt,
                    post.modifiedAt,
                    post.slug,
                ).from(post)
                .where(
                    post.deletedAt.isNull,
                    post.published.isTrue,
                    post.listed.isTrue,
                    post.isTempDraft.isFalse,
                    post.id.ne(targetPostId),
                    tokenCondition,
                )
        if (cursorCreatedAt != null && cursorId != null && cursorId > 0L) {
            query.where(
                post.createdAt
                    .lt(cursorCreatedAt)
                    .or(post.createdAt.eq(cursorCreatedAt).and(post.id.lt(cursorId))),
            )
        }
        return query
            .orderBy(post.createdAt.desc(), post.id.desc())
            .limit(safeLimit.toLong())
            .fetch()
            .map { tuple ->
                PublicBacklinkCandidateProjection(
                    id = tuple.get(post.id)!!,
                    title = tuple.get(post.title)!!,
                    summaryText = tuple.get(post.summaryText),
                    content = tuple.get(sliceExpr)!!,
                    createdAt = tuple.get(post.createdAt)!!,
                    modifiedAt = tuple.get(post.modifiedAt)!!,
                    slug = tuple.get(post.slug),
                )
            }
    }

    fun findPublishedSeriesPosts(
        seriesName: String,
        limit: Int,
    ): List<PublicSeriesPostItemDto> {
        val safeName = seriesName.trim().takeIf(String::isNotEmpty) ?: return emptyList()
        val safeLimit = limit.coerceIn(1, 200)
        return queryFactory
            .select(
                post.id,
                post.title,
                post.seriesOrder,
                post.createdAt,
                post.publishedAt,
                post.slug,
            ).from(post)
            .where(
                post.deletedAt.isNull,
                post.published.isTrue,
                post.listed.isTrue,
                post.seriesName.eq(safeName),
            ).orderBy(post.seriesOrder.asc().nullsLast(), post.createdAt.asc(), post.id.asc())
            .limit(safeLimit.toLong())
            .fetch()
            .map { tuple ->
                val createdAt = tuple.get(post.createdAt)!!
                PublicSeriesPostItemDto(
                    id = tuple.get(post.id)!!,
                    title = tuple.get(post.title)!!,
                    seriesOrder = tuple.get(post.seriesOrder),
                    createdAt = createdAt,
                    publishedAt = tuple.get(post.publishedAt) ?: createdAt,
                    slug = tuple.get(post.slug),
                )
            }
    }

    fun findPublicSeriesArchiveRows(): List<PublicSeriesArchiveRowProjection> =
        queryFactory
            .select(
                post.id,
                post.seriesName,
                post.seriesOrder,
                post.title,
                post.summaryText,
                post.createdAt,
                post.modifiedAt,
                post.publishedAt,
                post.slug,
            ).from(post)
            .where(
                post.deletedAt.isNull,
                post.published.isTrue,
                post.listed.isTrue,
                post.isTempDraft.isFalse,
                post.seriesName.isNotNull,
                post.seriesName.ne(""),
            ).orderBy(post.seriesOrder.asc().nullsLast(), post.createdAt.asc(), post.id.asc())
            .fetch()
            .mapNotNull { tuple ->
                val rawSeriesName = tuple.get(post.seriesName)?.trim()?.takeIf(String::isNotEmpty) ?: return@mapNotNull null
                val createdAt = tuple.get(post.createdAt)!!
                PublicSeriesArchiveRowProjection(
                    id = tuple.get(post.id)!!,
                    seriesName = rawSeriesName,
                    seriesOrder = tuple.get(post.seriesOrder),
                    title = tuple.get(post.title)!!,
                    summary = tuple.get(post.summaryText)?.trim().orEmpty(),
                    createdAt = createdAt,
                    modifiedAt = tuple.get(post.modifiedAt)!!,
                    publishedAt = tuple.get(post.publishedAt) ?: createdAt,
                    slug = tuple.get(post.slug),
                )
            }

    fun findPublicSeriesPostTags(em: EntityManager?): Map<Long, List<String>> {
        if (em == null) return emptyMap()
        val sql =
            """
            SELECT pti.post_id, pti.tag
            FROM post_tag_index pti
            JOIN post p ON p.id = pti.post_id
            WHERE p.deleted_at IS NULL
              AND p.published IS TRUE
              AND p.listed IS TRUE
              AND p.is_temp_draft IS FALSE
              AND p.series_name IS NOT NULL
              AND p.series_name <> ''
            ORDER BY pti.post_id ASC, LOWER(pti.tag) ASC
            """.trimIndent()

        @Suppress("UNCHECKED_CAST")
        val rows = em.createNativeQuery(sql).resultList as List<Array<Any?>>
        if (rows.isEmpty()) return emptyMap()
        val result = LinkedHashMap<Long, MutableList<String>>()
        for (row in rows) {
            val postId = (row[0] as? Number)?.toLong() ?: continue
            val tag = row[1]?.toString()?.trim()?.takeIf(String::isNotEmpty) ?: continue
            result.getOrPut(postId) { ArrayList(4) }.add(tag)
        }
        return result
    }

    fun findDistinctSeriesNamesByAuthor(
        authorId: Long,
        limit: Int,
    ): List<String> {
        val safeLimit = limit.coerceIn(1, 100)
        return queryFactory
            .selectDistinct(post.seriesName)
            .from(post)
            .where(
                post.deletedAt.isNull,
                post.author.id.eq(authorId),
                post.seriesName.isNotNull,
            ).orderBy(post.seriesName.asc())
            .limit(safeLimit.toLong())
            .fetch()
            .mapNotNull { it?.trim()?.takeIf(String::isNotEmpty) }
    }

    private fun buildNarrowedBacklinkCondition(
        targetPostId: Long,
        targetTitle: String,
    ): BooleanExpression {
        val pathCondition = post.content.containsIgnoreCase("/posts/$targetPostId")
        val idWikilinkCondition = post.content.contains("[[").and(post.content.contains(targetPostId.toString()))
        val titleTokens = extractBacklinkTitleTokens(targetTitle)
        if (titleTokens.isEmpty()) {
            return pathCondition.or(idWikilinkCondition)
        }
        val titleWikilinkCondition =
            titleTokens.fold(post.content.contains("[[")) { acc, token ->
                acc.and(post.content.containsIgnoreCase(token))
            }
        return pathCondition.or(idWikilinkCondition).or(titleWikilinkCondition)
    }

    internal fun extractBacklinkTitleTokens(rawTitle: String): List<String> {
        val len = rawTitle.length
        if (len == 0) return emptyList()
        val tokens = ArrayList<String>(MAX_BACKLINK_TITLE_TOKENS)
        val seen = HashSet<String>(MAX_BACKLINK_TITLE_TOKENS * 2)
        var i = 0
        while (i < len && tokens.size < MAX_BACKLINK_TITLE_TOKENS) {
            while (i < len && PostSearchQueryPredicateBuilder.isSearchWhitespace(rawTitle[i])) i++
            if (i >= len) break
            val start = i
            while (i < len && !PostSearchQueryPredicateBuilder.isSearchWhitespace(rawTitle[i])) i++
            val token = rawTitle.substring(start, i).lowercase()
            if (seen.add(token)) {
                tokens.add(token)
            }
        }
        return tokens
    }

    private fun fetchPublicBacklinkCandidates(
        targetPostId: Long,
        pathToken: String,
        safeLimit: Int,
        includeWikilinkToken: Boolean,
    ): List<PublicBacklinkCandidateProjection> {
        val tokenCondition =
            if (includeWikilinkToken) {
                post.content.contains("[[").or(post.content.contains(pathToken))
            } else {
                post.content.contains(pathToken)
            }
        return queryFactory
            .select(
                post.id,
                post.title,
                post.summaryText,
                backlinkContentPrefixExpr,
                post.createdAt,
                post.modifiedAt,
                post.slug,
            ).from(post)
            .where(
                post.deletedAt.isNull,
                post.published.isTrue,
                post.listed.isTrue,
                post.isTempDraft.isFalse,
                post.id.ne(targetPostId),
                tokenCondition,
            ).orderBy(post.createdAt.desc(), post.id.desc())
            .limit(safeLimit.toLong())
            .fetch()
            .map { tuple ->
                PublicBacklinkCandidateProjection(
                    id = tuple.get(post.id)!!,
                    title = tuple.get(post.title)!!,
                    summaryText = tuple.get(post.summaryText),
                    content = tuple.get(backlinkContentPrefixExpr)!!,
                    createdAt = tuple.get(post.createdAt)!!,
                    modifiedAt = tuple.get(post.modifiedAt)!!,
                    slug = tuple.get(post.slug),
                )
            }
    }

    companion object {
        private val backlinkContentPrefixExpr: Expression<String> =
            Expressions.stringTemplate("substring({0}, 1, 131072)", post.content)

        // 임의·조정 가능 값: 사이트맵·위키링크 카탈로그·백링크 후보 쿼리의 단일 조회 행 상한이다.
        // 벤치마크 근거가 없으므로 게시글 수 증가에 따라 쿼리 지연과 메모리 사용량을 보고 조정할 수 있다.
        private const val MAX_PUBLIC_SITEMAP_LIMIT = 10_000

        // Sitemap 커서 페이지네이션 hasNext lookahead(+1) 포함 상한
        private const val MAX_PUBLIC_SITEMAP_FETCH_LIMIT = MAX_PUBLIC_SITEMAP_LIMIT + 1
        private const val MAX_WIKILINK_CATALOG_LIMIT = 5_000
        private const val MAX_BACKLINK_CANDIDATE_LIMIT = 200

        // 장문 게시글 백링크 조회 시 DB 문자열 슬라이스 절대 상한(1 Mi chars, OOM 방지)
        private const val MAX_BACKLINK_HARD_SCAN_CHARS = 1_048_576

        // 백링크 SQL 후보 압축 시 대상 제목에서 추출할 최대 토큰 수(임의 조정 가능)
        private const val MAX_BACKLINK_TITLE_TOKENS = 5
    }
}
