package com.back.boundedContexts.post.adapter.persistence

import com.back.boundedContexts.post.dto.PublicSearchFacetsResBody
import com.back.boundedContexts.post.dto.PublicSeriesFacetCountDto
import com.back.boundedContexts.post.dto.TagCountDto
import com.back.standard.dto.post.type1.PostSearchSortType1
import jakarta.persistence.EntityManager
import jakarta.persistence.Query
import org.springframework.data.domain.Pageable
import org.springframework.transaction.support.TransactionSynchronizationManager

/**
 * PGroonga 기반 공개 게시글 검색·하이라이트 스니펫·패싯 집계 실행기.
 *
 * `WITH pg_hits AS MATERIALIZED (...)`로 PGroonga 인덱스 스캔 경로를 고정해
 * `pgroonga_score(tableoid, ctid)` 실측 점수를 확보하고, 다중 토큰 AND-우선 순위,
 * `pgroonga_snippet_html` Fail-Closed 정제, 태그·시리즈 패싯 필터를 제공한다.
 */
internal class PostPGroongaSearchExecutor(
    private val entityManager: EntityManager,
) {
    data class PagedIdLookupResult(
        val ids: List<Long>,
        val hasMore: Boolean,
    )

    fun findPublicSearchIds(
        plan: PGroongaQueryUtils.SearchQueryPlan,
        safeTagToken: String?,
        safeSeries: String,
        pageable: Pageable,
    ): PagedIdLookupResult {
        val pgQuery = plan.pgroongaMatchQuery ?: return PagedIdLookupResult(emptyList(), hasMore = false)
        val tokens = plan.tokens
        if (tokens.isEmpty()) return PagedIdLookupResult(emptyList(), hasMore = false)

        val facetClauses = buildFacetWhereClauses("p", safeTagToken, safeSeries)
        val tokenAnyTagPredicate =
            tokens.indices.joinToString(" OR ") { idx ->
                "LOWER(pti_m.tag) LIKE :likeTok$idx ESCAPE '\\'"
            }
        val tokenConditionExprs =
            tokens.indices.map { idx ->
                "(ARRAY[p.title::text, p.content::text] &@~ :pgTok$idx OR " +
                    "EXISTS (SELECT 1 FROM post_tag_index pti_m2 WHERE pti_m2.post_id = p.id " +
                    "AND LOWER(pti_m2.tag) LIKE :likeTok$idx ESCAPE '\\'))"
            }
        val allTokensMatchedExpr =
            "CASE WHEN (${tokenConditionExprs.joinToString(" AND ")}) THEN 1 ELSE 0 END"
        val matchedTokenCountExpr =
            tokenConditionExprs.joinToString(" + ") { cond -> "(CASE WHEN $cond THEN 1 ELSE 0 END)" }
        val titlePhraseExpr =
            "(CASE WHEN LOWER(p.title) LIKE :phraseLike ESCAPE '\\' THEN 100 ELSE 0 END)"
        val titleTokensExpr =
            tokens.indices.joinToString(" + ") { idx ->
                "(CASE WHEN LOWER(p.title) LIKE :likeTok$idx ESCAPE '\\' THEN 25 ELSE 0 END)"
            }
        val tagTokensExpr =
            tokens.indices.joinToString(" + ") { idx ->
                "(CASE WHEN EXISTS (SELECT 1 FROM post_tag_index pti_t WHERE pti_t.post_id = p.id " +
                    "AND LOWER(pti_t.tag) LIKE :likeTok$idx ESCAPE '\\') THEN 15 ELSE 0 END)"
            }
        val fieldBoostExpr = "($titlePhraseExpr + $titleTokensExpr + $tagTokensExpr)"
        val orderByClause =
            buildOrderByClause(
                pageable = pageable,
                allTokensMatchedExpr = allTokensMatchedExpr,
                matchedTokenCountExpr = matchedTokenCountExpr,
                fieldBoostExpr = fieldBoostExpr,
            )

        val sql =
            """
            WITH pg_hits AS MATERIALIZED (
                SELECT p.id, pgroonga_score(p.tableoid, p.ctid) AS pg_score
                FROM post p
                WHERE p.deleted_at IS NULL
                  AND p.published IS TRUE
                  AND p.listed IS TRUE
                  AND p.is_temp_draft IS FALSE
                  $facetClauses
                  AND ARRAY[p.title::text, p.content::text] &@~ :pgQuery
            ),
            tag_hits AS (
                SELECT DISTINCT pti_m.post_id AS id
                FROM post_tag_index pti_m
                JOIN post p ON p.id = pti_m.post_id
                WHERE p.deleted_at IS NULL
                  AND p.published IS TRUE
                  AND p.listed IS TRUE
                  AND p.is_temp_draft IS FALSE
                  $facetClauses
                  AND ($tokenAnyTagPredicate)
                  AND NOT EXISTS (SELECT 1 FROM pg_hits ph WHERE ph.id = pti_m.post_id)
            ),
            candidates AS (
                SELECT id, pg_score FROM pg_hits
                UNION ALL
                SELECT id, 0.0::double precision AS pg_score FROM tag_hits
            )
            SELECT p.id
            FROM candidates c
            JOIN post p ON p.id = c.id
            ORDER BY $orderByClause
            LIMIT :limit OFFSET :offset
            """.trimIndent()

        val sortProp = pageable.sort.firstOrNull()?.property
        val usesFieldBoost =
            sortProp != PostSearchSortType1.HIT_COUNT.property &&
                sortProp != PostSearchSortType1.LIKES_COUNT.property

        val rows =
            withIndexScanHint {
                val query = entityManager.createNativeQuery(sql)
                bindSearchParams(query, plan, pgQuery, safeTagToken, safeSeries, bindPhraseLike = usesFieldBoost)
                query.setParameter("limit", pageable.pageSize + 1)
                query.setParameter("offset", pageable.offset)
                @Suppress("UNCHECKED_CAST")
                query.resultList as List<Any?>
            }

        val allIds = rows.mapNotNull { (it as? Number)?.toLong() }
        val hasMore = allIds.size > pageable.pageSize
        val ids = if (hasMore) allIds.take(pageable.pageSize) else allIds
        return PagedIdLookupResult(ids = ids, hasMore = hasMore)
    }

    fun findSearchHighlightSnippets(
        plan: PGroongaQueryUtils.SearchQueryPlan,
        postIds: List<Long>,
    ): Map<Long, String> {
        val snippetQuery = plan.pgroongaSnippetQuery ?: return emptyMap()
        if (postIds.isEmpty()) return emptyMap()

        val sql =
            """
            WITH kw AS (
                SELECT pgroonga_query_extract_keywords(:snippetQuery) AS terms
            )
            SELECT p.id,
                   CASE
                       WHEN cardinality(kw.terms) > 0
                           THEN array_to_string(pgroonga_snippet_html(p.title, kw.terms), ' ... ')
                       ELSE ''
                   END AS title_snip,
                   CASE
                       WHEN cardinality(kw.terms) > 0
                           THEN array_to_string(pgroonga_snippet_html(left(p.content, $SNIPPET_CONTENT_SCAN_CHARS), kw.terms), ' ... ')
                       ELSE ''
                   END AS content_snip
            FROM post p
            CROSS JOIN kw
            WHERE p.id IN (:ids)
              AND p.deleted_at IS NULL
            """.trimIndent()

        val query = entityManager.createNativeQuery(sql)
        query.setParameter("snippetQuery", snippetQuery)
        query.setParameter("ids", postIds)

        @Suppress("UNCHECKED_CAST")
        val rows = query.resultList as List<Array<Any?>>
        if (rows.isEmpty()) return emptyMap()

        val result = LinkedHashMap<Long, String>(rows.size)
        for (row in rows) {
            val postId = (row.getOrNull(0) as? Number)?.toLong() ?: continue
            val rawTitleSnip = row.getOrNull(1)?.toString()
            val rawContentSnip = row.getOrNull(2)?.toString()
            val sanitized =
                PGroongaSnippetSanitizer.sanitize(rawContentSnip)
                    ?: PGroongaSnippetSanitizer.sanitize(rawTitleSnip)
            if (!sanitized.isNullOrEmpty()) {
                result[postId] = sanitized
            }
        }
        return result
    }

    fun findPublicSearchFacets(
        plan: PGroongaQueryUtils.SearchQueryPlan,
        safeTagToken: String?,
        safeSeries: String,
    ): PublicSearchFacetsResBody {
        if (plan.isUnsatisfiableInput) return PublicSearchFacetsResBody()

        val pgQuery = plan.pgroongaMatchQuery
        val tokens = plan.tokens
        val facetClauses = buildFacetWhereClauses("p", safeTagToken, safeSeries)

        val matchedCte =
            if (pgQuery == null || tokens.isEmpty()) {
                """
                WITH matched_posts AS MATERIALIZED (
                    SELECT p.id, p.series_name
                    FROM post p
                    WHERE p.deleted_at IS NULL
                      AND p.published IS TRUE
                      AND p.listed IS TRUE
                      AND p.is_temp_draft IS FALSE
                      $facetClauses
                )
                """.trimIndent()
            } else {
                val tokenAnyTagPredicate =
                    tokens.indices.joinToString(" OR ") { idx ->
                        "LOWER(pti_m.tag) LIKE :likeTok$idx ESCAPE '\\'"
                    }
                """
                WITH pg_hits AS MATERIALIZED (
                    SELECT p.id, p.series_name
                    FROM post p
                    WHERE p.deleted_at IS NULL
                      AND p.published IS TRUE
                      AND p.listed IS TRUE
                      AND p.is_temp_draft IS FALSE
                      $facetClauses
                      AND ARRAY[p.title::text, p.content::text] &@~ :pgQuery
                ),
                tag_hits AS (
                    SELECT DISTINCT pti_m.post_id AS id, p.series_name
                    FROM post_tag_index pti_m
                    JOIN post p ON p.id = pti_m.post_id
                    WHERE p.deleted_at IS NULL
                      AND p.published IS TRUE
                      AND p.listed IS TRUE
                      AND p.is_temp_draft IS FALSE
                      $facetClauses
                      AND ($tokenAnyTagPredicate)
                      AND NOT EXISTS (SELECT 1 FROM pg_hits ph WHERE ph.id = pti_m.post_id)
                ),
                matched_posts AS MATERIALIZED (
                    SELECT id, series_name FROM pg_hits
                    UNION ALL
                    SELECT id, series_name FROM tag_hits
                )
                """.trimIndent()
            }

        val facetsSql =
            """
            $matchedCte
            SELECT 'total'::text AS kind, ''::text AS name, COUNT(*)::bigint AS cnt
            FROM matched_posts
            UNION ALL
            SELECT kind, name, cnt FROM (
                SELECT 'tag'::text AS kind, MIN(pti.tag)::text AS name, COUNT(DISTINCT pti.post_id)::bigint AS cnt
                FROM post_tag_index pti
                JOIN matched_posts mp ON mp.id = pti.post_id
                GROUP BY LOWER(pti.tag)
                ORDER BY cnt DESC, LOWER(MIN(pti.tag)) ASC
                LIMIT $MAX_FACET_ITEMS
            ) tag_facets
            UNION ALL
            SELECT kind, name, cnt FROM (
                SELECT 'series'::text AS kind, MIN(BTRIM(mp.series_name))::text AS name, COUNT(*)::bigint AS cnt
                FROM matched_posts mp
                WHERE mp.series_name IS NOT NULL
                  AND BTRIM(mp.series_name) <> ''
                GROUP BY LOWER(BTRIM(mp.series_name))
                ORDER BY cnt DESC, LOWER(MIN(BTRIM(mp.series_name))) ASC
                LIMIT $MAX_FACET_ITEMS
            ) series_facets
            """.trimIndent()

        fun bindCommon(query: Query) {
            if (!safeTagToken.isNullOrBlank()) {
                query.setParameter("filterTagLower", safeTagToken)
            }
            if (safeSeries.isNotBlank()) {
                query.setParameter("filterSeriesLower", safeSeries.lowercase())
            }
            if (pgQuery != null && tokens.isNotEmpty()) {
                query.setParameter("pgQuery", pgQuery)
                tokens.forEachIndexed { idx, token ->
                    query.setParameter("likeTok$idx", "%${PGroongaQueryUtils.escapeSqlLikePattern(token.lowercase())}%")
                }
            }
        }

        val usesPgroongaQuery = pgQuery != null && tokens.isNotEmpty()
        val runQuery: () -> List<Array<Any?>> = {
            @Suppress("UNCHECKED_CAST")
            entityManager.createNativeQuery(facetsSql).also(::bindCommon).resultList as List<Array<Any?>>
        }
        val rows = if (usesPgroongaQuery) withIndexScanHint(runQuery) else runQuery()

        var totalPosts = 0L
        val tagFacets = mutableListOf<TagCountDto>()
        val seriesFacets = mutableListOf<PublicSeriesFacetCountDto>()
        for (row in rows) {
            val kind = row.getOrNull(0)?.toString()?.trim() ?: continue
            val count = (row.getOrNull(2) as? Number)?.toLong() ?: 0L
            when (kind) {
                "total" -> totalPosts = count
                "tag" -> {
                    val name =
                        row
                            .getOrNull(1)
                            ?.toString()
                            ?.trim()
                            ?.takeIf(String::isNotEmpty) ?: continue
                    val intCount = count.toInt()
                    if (intCount > 0) {
                        tagFacets += TagCountDto(tag = name, count = intCount)
                    }
                }
                "series" -> {
                    val name =
                        row
                            .getOrNull(1)
                            ?.toString()
                            ?.trim()
                            ?.takeIf(String::isNotEmpty) ?: continue
                    if (count > 0L) {
                        seriesFacets += PublicSeriesFacetCountDto(seriesName = name, count = count)
                    }
                }
            }
        }

        if (totalPosts == 0L) {
            return PublicSearchFacetsResBody()
        }

        tagFacets.sortWith(compareByDescending<TagCountDto> { it.count }.thenBy { it.tag.lowercase() })
        seriesFacets.sortWith(compareByDescending<PublicSeriesFacetCountDto> { it.count }.thenBy { it.seriesName.lowercase() })

        return PublicSearchFacetsResBody(
            tags = tagFacets,
            series = seriesFacets,
            totalPosts = totalPosts,
        )
    }

    private fun bindSearchParams(
        query: Query,
        plan: PGroongaQueryUtils.SearchQueryPlan,
        pgQuery: String,
        safeTagToken: String?,
        safeSeries: String,
        bindPhraseLike: Boolean,
    ) {
        query.setParameter("pgQuery", pgQuery)
        if (bindPhraseLike) {
            query.setParameter(
                "phraseLike",
                "%${PGroongaQueryUtils.escapeSqlLikePattern(plan.normalizedPhrase.lowercase())}%",
            )
        }
        plan.tokens.forEachIndexed { idx, token ->
            query.setParameter("pgTok$idx", "\"$token\"")
            query.setParameter("likeTok$idx", "%${PGroongaQueryUtils.escapeSqlLikePattern(token.lowercase())}%")
        }
        if (!safeTagToken.isNullOrBlank()) {
            query.setParameter("filterTagLower", safeTagToken)
        }
        if (safeSeries.isNotBlank()) {
            query.setParameter("filterSeriesLower", safeSeries.lowercase())
        }
    }

    private fun buildFacetWhereClauses(
        alias: String,
        safeTagToken: String?,
        safeSeries: String,
    ): String {
        val sb = StringBuilder()
        if (!safeTagToken.isNullOrBlank()) {
            sb.append(
                " AND EXISTS (SELECT 1 FROM post_tag_index pti_f " +
                    "WHERE pti_f.post_id = $alias.id AND LOWER(pti_f.tag) = :filterTagLower)",
            )
        }
        if (safeSeries.isNotBlank()) {
            sb.append(
                " AND $alias.series_name IS NOT NULL " +
                    "AND LOWER(BTRIM($alias.series_name)) = :filterSeriesLower",
            )
        }
        return sb.toString()
    }

    private fun buildOrderByClause(
        pageable: Pageable,
        allTokensMatchedExpr: String,
        matchedTokenCountExpr: String,
        fieldBoostExpr: String,
    ): String {
        val sort = pageable.sort.firstOrNull()
        return when (sort?.property) {
            PostSearchSortType1.HIT_COUNT.property ->
                "p.hit_count DESC, $allTokensMatchedExpr DESC, c.pg_score DESC, p.id DESC"
            PostSearchSortType1.LIKES_COUNT.property ->
                "p.likes_count DESC, $allTokensMatchedExpr DESC, c.pg_score DESC, p.id DESC"
            PostSearchSortType1.RELEVANCE.property ->
                "$allTokensMatchedExpr DESC, $matchedTokenCountExpr DESC, c.pg_score DESC, $fieldBoostExpr DESC, p.created_at DESC, p.id DESC"
            PostSearchSortType1.MODIFIED_AT.property -> {
                val dir = if (sort.isAscending) "ASC" else "DESC"
                "$allTokensMatchedExpr DESC, $matchedTokenCountExpr DESC, $fieldBoostExpr DESC, " +
                    "c.pg_score DESC, p.modified_at $dir, p.id $dir"
            }
            else -> {
                val dir = if (sort?.isAscending == true) "ASC" else "DESC"
                "$allTokensMatchedExpr DESC, $matchedTokenCountExpr DESC, $fieldBoostExpr DESC, " +
                    "c.pg_score DESC, p.created_at $dir, p.id $dir"
            }
        }
    }

    private fun <T> withIndexScanHint(block: () -> T): T {
        val activeTx = TransactionSynchronizationManager.isActualTransactionActive()
        if (!activeTx) {
            return block()
        }
        entityManager.createNativeQuery("SET LOCAL enable_seqscan = off").executeUpdate()
        return try {
            block()
        } finally {
            runCatching {
                entityManager.createNativeQuery("SET LOCAL enable_seqscan = on").executeUpdate()
            }
        }
    }

    private companion object {
        // 스니펫 생성 시 DB에서 자를 본문 스캔 상한(128 Ki chars, 임의 조정 가능)
        private const val SNIPPET_CONTENT_SCAN_CHARS = 131_072

        // 패싯 응답 태그·시리즈 최대 반환 개수(임의 조정 가능)
        private const val MAX_FACET_ITEMS = 50
    }
}
