package com.back.boundedContexts.post.adapter.persistence

import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.post.model.QPost.post
import com.back.standard.dto.post.type1.PostSearchSortType1
import com.querydsl.core.BooleanBuilder
import com.querydsl.core.Tuple
import com.querydsl.core.types.Expression
import com.querydsl.jpa.impl.JPAQuery
import com.querydsl.jpa.impl.JPAQueryFactory
import jakarta.persistence.EntityManager
import jakarta.persistence.Query
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.mockito.ArgumentMatchers.anyString
import org.mockito.Mockito
import org.mockito.Mockito.mock
import org.mockito.Mockito.`when`
import java.time.Instant

@DisplayName("PostRepositoryImpl 분해 협력자 단위 테스트")
class PostPersistenceCollaboratorsTest {
    private val predicateBuilder = PostSearchQueryPredicateBuilder()

    @Suppress("UNCHECKED_CAST")
    private fun <T> anyObject(): T {
        Mockito.any<T>()
        return null as T
    }

    private fun mockTuple(
        id: Long,
        title: String = "제목 $id",
        seriesName: String? = "시리즈A",
        seriesOrder: Int? = 1,
        summaryText: String? = " 요약 $id ",
        content: String = "[[대상 글]] /posts/1 본문",
        createdAt: Instant = Instant.parse("2026-12-01T00:00:00Z").plusSeconds(id),
        modifiedAt: Instant = Instant.parse("2026-12-01T01:00:00Z").plusSeconds(id),
        publishedAt: Instant? = Instant.parse("2026-12-01T02:00:00Z").plusSeconds(id),
        slug: String? = "slug-$id",
    ): Tuple {
        val tuple = mock(Tuple::class.java)
        `when`(tuple.get(Mockito.any<Expression<Any>>())).thenAnswer { invocation ->
            when (invocation.getArgument<Expression<*>>(0)) {
                post.id -> id
                post.title -> title
                post.seriesName -> seriesName
                post.seriesOrder -> seriesOrder
                post.summaryText -> summaryText
                post.createdAt -> createdAt
                post.modifiedAt -> modifiedAt
                post.publishedAt -> publishedAt
                post.slug -> slug
                else -> content
            }
        }
        return tuple
    }

    @Test
    @DisplayName("PostSearchQueryPredicateBuilder는 스코프·키워드·태그·커서·적합도 점수 전 분기를 생성한다")
    fun searchQueryPredicateBuilderCoversAllPaths() {
        val author = Member(id = 7L, username = "writer", nickname = "작가", apiKey = "k")

        val publicBuilder = BooleanBuilder()
        predicateBuilder.appendSearchScopePredicates(
            builder = publicBuilder,
            author = author,
            normalizedKw = "Kotlin AND Spring",
            safeTagToken = "kotlin",
            safeSeries = "시리즈",
            publicOnly = true,
            adminStatus = "all",
        )
        assertThat(publicBuilder.toString()).contains("post.published = true").contains("post.listed = true")

        listOf("draft", "published", "private", "unlisted", "all").forEach { status ->
            val adminBuilder = BooleanBuilder()
            predicateBuilder.appendSearchScopePredicates(
                builder = adminBuilder,
                author = null,
                normalizedKw = "   ",
                safeTagToken = null,
                safeSeries = "",
                publicOnly = false,
                adminStatus = status,
            )
            if (status != "all") {
                assertThat(adminBuilder.hasValue()).isTrue()
            }
        }

        // buildKeywordTokenPredicate blank/whitespace token (normalizedTag == null) & non-blank token
        assertThat(predicateBuilder.buildKeywordTokenPredicate("   ").toString()).contains("1 = 0")
        assertThat(predicateBuilder.buildPGroongaMatchPredicate("()\\").toString()).isEqualTo("1 = 0")
        assertThat(predicateBuilder.sanitizePGroongaQueryToken("Kotlin\u00A0Spring OR 한글")).isEqualTo("kotlin spring or 한글")

        // buildCursorPredicate: guards, millis vs micros, all PostSearchSortType1 entries
        assertThat(predicateBuilder.buildCursorPredicate(null, 1L, PostSearchSortType1.CREATED_AT)).isNull()
        assertThat(predicateBuilder.buildCursorPredicate(1_000L, null, PostSearchSortType1.CREATED_AT)).isNull()
        assertThat(predicateBuilder.buildCursorPredicate(1_000L, 0L, PostSearchSortType1.CREATED_AT)).isNull()

        val millisCursor = 1_700_000_000_000L
        val microsCursor = 1_700_000_000_000_123L
        PostSearchSortType1.entries.forEach { sort ->
            assertThat(predicateBuilder.buildCursorPredicate(millisCursor, 5L, sort)).isNotNull()
            assertThat(predicateBuilder.buildCursorPredicate(microsCursor, 5L, sort)).isNotNull()
        }

        // buildSafeTagToken
        assertThat(predicateBuilder.buildSafeTagToken(null)).isNull()
        assertThat(predicateBuilder.buildSafeTagToken("  ")).isNull()
        assertThat(predicateBuilder.buildSafeTagToken(" Kotlin ")).isEqualTo("kotlin")

        // buildKeywordRelevanceExpression: empty, multi-term with duplicates/short tokens/special escapes/non-ASCII
        assertThat(predicateBuilder.buildKeywordRelevanceExpression("   ").toString()).isEqualTo("0")
        val relevanceExpr = predicateBuilder.buildKeywordRelevanceExpression("Kotlin_100% \\a\\b kotlin x cc dd ee ff 한글")
        assertThat(relevanceExpr.toString()).contains("case when")

        // isSearchWhitespace ASCII & non-ASCII
        assertThat(PostSearchQueryPredicateBuilder.isSearchWhitespace(' ')).isTrue()
        assertThat(PostSearchQueryPredicateBuilder.isSearchWhitespace('k')).isFalse()
        assertThat(PostSearchQueryPredicateBuilder.isSearchWhitespace('\u2003')).isTrue()
        assertThat(PostSearchQueryPredicateBuilder.isSearchWhitespace('가')).isFalse()
    }

    @Test
    @DisplayName("PostPublicMetadataQueryDelegate는 사이트맵·위키링크·백링크·시리즈 메타데이터 쿼리 전 분기를 검증한다")
    fun metadataQueryDelegateCoversAllPaths() {
        val queryFactory = mock(JPAQueryFactory::class.java)

        @Suppress("UNCHECKED_CAST")
        val tupleQuery = mock(JPAQuery::class.java, Mockito.RETURNS_SELF) as JPAQuery<Tuple>

        @Suppress("UNCHECKED_CAST")
        val stringQuery = mock(JPAQuery::class.java, Mockito.RETURNS_SELF) as JPAQuery<String?>

        `when`(
            queryFactory.select(
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
            ),
        ).thenReturn(tupleQuery)
        `when`(
            queryFactory.select(
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
            ),
        ).thenReturn(tupleQuery)
        `when`(
            queryFactory.select(
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
            ),
        ).thenReturn(tupleQuery)
        `when`(
            queryFactory.select(
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
            ),
        ).thenReturn(tupleQuery)
        `when`(
            queryFactory.select(
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
                anyObject<Expression<*>>(),
            ),
        ).thenReturn(tupleQuery)
        `when`(queryFactory.selectDistinct(post.seriesName)).thenReturn(stringQuery)

        val delegate = PostPublicMetadataQueryDelegate(queryFactory)

        // Sitemap: null publishedAt vs non-null, cursor null / 0 / positive
        val row1 = mockTuple(id = 1L, publishedAt = null)
        val row2 = mockTuple(id = 2L, summaryText = null)
        `when`(tupleQuery.fetch()).thenReturn(listOf(row1, row2))
        assertThat(delegate.findPublicSitemapItems(10)).hasSize(2)
        assertThat(delegate.findPublicSitemapItemsAfter(10, 0L)).hasSize(2)
        assertThat(delegate.findPublicSitemapItemsAfter(10, 5L)).hasSize(2)

        // Wikilink catalog
        assertThat(delegate.findPublicWikilinkCatalogItems(10)).hasSize(2)

        // Backlink candidates: invalid guards, primary < limit, pathMatches empty, pathMatches non-empty merge + break
        assertThat(delegate.findPublicBacklinkCandidates(0L, 5)).isEmpty()
        assertThat(delegate.findPublicBacklinkCandidates(10L, 0)).isEmpty()
        `when`(tupleQuery.fetch()).thenReturn(listOf(row1))
        assertThat(delegate.findPublicBacklinkCandidates(10L, 5)).hasSize(1)

        val row3 = mockTuple(id = 3L)
        `when`(tupleQuery.fetch())
            .thenReturn(listOf(row1, row2))
            .thenReturn(emptyList())
        assertThat(delegate.findPublicBacklinkCandidates(10L, 2)).hasSize(2)

        `when`(tupleQuery.fetch())
            .thenReturn(listOf(row1, row2))
            .thenReturn(listOf(row3))
        val merged = delegate.findPublicBacklinkCandidates(10L, 2)
        assertThat(merged.map { it.id }).containsExactly(3L, 1L)

        // Backlink candidates page: guards, blank title vs >5 duplicate tokens, cursor null & non-null
        assertThat(delegate.findPublicBacklinkCandidatesPage(0L, "t", null, null, 5, 100)).isEmpty()
        assertThat(delegate.findPublicBacklinkCandidatesPage(1L, "t", null, null, 0, 100)).isEmpty()
        assertThat(delegate.findPublicBacklinkCandidatesPage(1L, "t", null, null, 5, 0)).isEmpty()
        `when`(tupleQuery.fetch()).thenReturn(listOf(row1))
        assertThat(delegate.findPublicBacklinkCandidatesPage(1L, "", null, 0L, 5, 100)).hasSize(1)
        assertThat(delegate.findPublicBacklinkCandidatesPage(1L, " \u2003 ", null, 0L, 5, 100)).hasSize(1)
        assertThat(delegate.findPublicBacklinkCandidatesPage(1L, "a a b c d e f", Instant.now(), 9L, 5, 100)).hasSize(1)
        assertThat(delegate.extractBacklinkTitleTokens("")).isEmpty()
        assertThat(delegate.extractBacklinkTitleTokens(" \u2003 ")).isEmpty()
        assertThat(delegate.extractBacklinkTitleTokens("Kotlin\u2003")).containsExactly("kotlin")

        Mockito.clearInvocations(tupleQuery)
        assertThat(delegate.findPublicBacklinkCandidatesPage(1L, "Kotlin\u2003Spring\u2003", null, null, 5, 100)).hasSize(1)
        val wherePredicateDump =
            Mockito
                .mockingDetails(tupleQuery)
                .invocations
                .filter { it.method.name == "where" }
                .joinToString("\n") { inv ->
                    inv.arguments.joinToString(",") { arg ->
                        (arg as? Array<*>)?.joinToString(",") ?: arg.toString()
                    }
                }
        assertThat(wherePredicateDump)
            .contains("kotlin")
            .contains("spring")
            .doesNotContain("containsIc(post.content,)")

        // Series posts: blank series -> empty, valid series with publishedAt null/non-null
        assertThat(delegate.findPublishedSeriesPosts("   ", 10)).isEmpty()
        `when`(tupleQuery.fetch()).thenReturn(listOf(row1, row2))
        assertThat(delegate.findPublishedSeriesPosts("시리즈A", 10)).hasSize(2)

        // Series archive rows: blank seriesName filtered out
        val blankSeriesRow = mockTuple(id = 9L, seriesName = "   ", summaryText = null, publishedAt = null)
        `when`(tupleQuery.fetch()).thenReturn(listOf(blankSeriesRow, row1, row2))
        assertThat(delegate.findPublicSeriesArchiveRows()).hasSize(2)

        // findPublicSeriesPostTags: null em, empty rows, invalid number/blank tag rows, valid tags
        assertThat(delegate.findPublicSeriesPostTags(null)).isEmpty()
        val em = mock(EntityManager::class.java)
        val nativeQuery = mock(Query::class.java)
        `when`(em.createNativeQuery(anyString())).thenReturn(nativeQuery)
        `when`(nativeQuery.resultList)
            .thenReturn(emptyList<Array<Any?>>())
            .thenReturn(
                listOf(
                    arrayOf<Any?>("bad-id", "kotlin"),
                    arrayOf<Any?>(1L, null),
                    arrayOf<Any?>(1L, "   "),
                    arrayOf<Any?>(1L, "kotlin"),
                    arrayOf<Any?>(1L, "spring"),
                ),
            )
        assertThat(delegate.findPublicSeriesPostTags(em)).isEmpty()
        assertThat(delegate.findPublicSeriesPostTags(em)).containsEntry(1L, listOf("kotlin", "spring"))

        // findDistinctSeriesNamesByAuthor: null/blank filtered
        `when`(stringQuery.fetch()).thenReturn(listOf(null, "  ", "시리즈A", "시리즈B"))
        assertThat(delegate.findDistinctSeriesNamesByAuthor(1L, 10)).containsExactly("시리즈A", "시리즈B")
    }
}
