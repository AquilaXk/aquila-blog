package com.back.boundedContexts.post.adapter.persistence

import com.back.standard.dto.post.type1.PostSearchSortType1
import jakarta.persistence.EntityManager
import jakarta.persistence.Query
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.mockito.ArgumentMatchers.anyString
import org.mockito.BDDMockito.given
import org.mockito.Mockito.mock
import org.springframework.data.domain.PageRequest
import org.springframework.data.domain.Sort

@DisplayName("PGroonga 쿼리 정규화 및 스니펫 HTML 정제 Fail-Closed 단위 테스트")
class PGroongaSanitizerAndQueryUtilsTest {
    @Test
    @DisplayName("다중 토큰 쿼리는 AND-우선 OR 확장 PGroonga 표현식을 만들고 중복·길이 상한을 강제한다")
    fun buildsAndFirstExpandedQueryWithCaps() {
        val single = PGroongaQueryUtils.buildPlan("  Kotlin  ")
        assertThat(single.tokens).containsExactly("Kotlin")
        assertThat(single.pgroongaMatchQuery).isEqualTo("\"Kotlin\"")
        assertThat(single.pgroongaSnippetQuery).isEqualTo("\"Kotlin\"")

        val multi = PGroongaQueryUtils.buildPlan("Kotlin   spring   kotlin  boot")
        assertThat(multi.tokens).containsExactly("Kotlin", "spring", "boot")
        assertThat(multi.pgroongaMatchQuery)
            .isEqualTo("(\"Kotlin\" \"spring\" \"boot\") OR \"Kotlin\" OR \"spring\" OR \"boot\"")
        assertThat(multi.pgroongaSnippetQuery).isEqualTo("\"Kotlin\" OR \"spring\" OR \"boot\"")

        val tooManyTokens = PGroongaQueryUtils.buildPlan((1..20).joinToString(" ") { "tok$it" })
        assertThat(tooManyTokens.tokens).hasSize(PGroongaQueryUtils.MAX_SEARCH_TOKENS)

        val oversized = PGroongaQueryUtils.buildPlan("a".repeat(600))
        assertThat(oversized.tokens.single()).hasSize(PGroongaQueryUtils.MAX_TOKEN_LENGTH)
    }

    @Test
    @DisplayName("악의적·문법 파괴 검색어 입력에도 PGroonga 구문 오류 없이 안전하게 정제 또는 빈 결과를 반환한다")
    fun handlesMaliciousSearchInputsSafely() {
        val emptyOrOperatorOnly = listOf("", "   ", "\"((\\", "\"\"\"\\\\", "***", "\u0000\u0007\u001F", "---")
        emptyOrOperatorOnly.forEach { raw ->
            val plan = PGroongaQueryUtils.buildPlan(raw)
            assertThat(plan.tokens).isEmpty()
            assertThat(plan.pgroongaMatchQuery).isNull()
        }

        val mixedSpecial = PGroongaQueryUtils.buildPlan("\"(spring_boot)\\ * OR '1=1' <script>alert(1)</script>")
        assertThat(mixedSpecial.tokens).containsExactly("spring_boot", "OR", "1=1", "script", "alert", "1")
        assertThat(mixedSpecial.pgroongaMatchQuery).doesNotContain("\\").contains("\"spring_boot\"").contains("\"OR\"")

        assertThat(PGroongaQueryUtils.normalizeFacetFilter("a".repeat(121))).isEmpty()
        assertThat(PGroongaQueryUtils.normalizeFacetFilter("bad\u0000tag")).isEmpty()
        assertThat(PGroongaQueryUtils.normalizeFacetFilter("  Backend Core  ")).isEqualTo("Backend Core")
    }

    @Test
    @DisplayName("PGroonga 스니펫 정제기는 하이라이트 <mark>만 허용하고 XSS·비인가 태그·미닫힘 태그를 Fail-Closed 이스케이프한다")
    fun sanitizesSnippetsFailClosedAgainstXssAndMalformedHtml() {
        val safeSnippet =
            PGroongaSnippetSanitizer.sanitize(
                "앞부분 <span class=\"keyword\">Kotlin</span> &amp; <span class=\"keyword\">Spring</span> 뒷부분",
            )
        assertThat(safeSnippet).isEqualTo("앞부분 <mark>Kotlin</mark> &amp; <mark>Spring</mark> 뒷부분")

        // DB에서 반환된 기존 이스케이프된 script와 만약의 미이스케이프 script/속성 주입을 모두 무력화한다.
        val escapedXss =
            PGroongaSnippetSanitizer.sanitize(
                "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; <span class=\"keyword\">Kotlin</span>",
            )
        assertThat(escapedXss).isEqualTo("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; <mark>Kotlin</mark>")

        val rawInjectedHtml =
            PGroongaSnippetSanitizer.sanitize(
                "<img src=x onerror=alert(1)><span class=\"keyword\" onclick=\"evil()\">bad</span>" +
                    "<span class=\"keyword\">good</span><script>evil()</script>",
            )
        assertThat(rawInjectedHtml)
            .doesNotContain("<img")
            .doesNotContain("<script")
            .doesNotContain("onclick=\"evil()")
            .contains("&lt;img src=x onerror=alert(1)&gt;")
            .contains("<mark>good</mark>")
            .contains("&lt;script&gt;evil()&lt;/script&gt;")

        // 절단 경계에서 <span class="keyword">가 열려 있어도 </mark>를 닫아 균형을 보장한다.
        val unclosedLong =
            "<span class=\"keyword\">" + "A".repeat(PGroongaSnippetSanitizer.MAX_VISIBLE_CHARS + 40) + "</span>"
        val sanitizedLong = PGroongaSnippetSanitizer.sanitize(unclosedLong)!!
        assertThat(sanitizedLong).startsWith("<mark>").endsWith("</mark>...")

        assertThat(PGroongaSnippetSanitizer.sanitize(null)).isNull()
        assertThat(PGroongaSnippetSanitizer.sanitize("   \n\t  ")).isNull()
        assertThat(PGroongaSnippetSanitizer.sanitize("<span class=\"keyword\">  \u0001  </span>")).isNull()

        val entitiesAndSurrogate =
            PGroongaSnippetSanitizer.sanitize(
                "🚀\n\r\t &lt;&gt;&amp;&quot;&#39;&#x27;&apos; &#X27; &unknown; \u0007text",
            )
        assertThat(entitiesAndSurrogate).isEqualTo("🚀    &lt;&gt;&amp;&quot;&#39;&#39;&#39; &#39; &amp;unknown; text")

        val likeEscaped = PGroongaQueryUtils.escapeSqlLikePattern("a%b_c\\d")
        assertThat(likeEscaped).isEqualTo("a\\%b\\_c\\\\d")

        val unicodePlan =
            PGroongaQueryUtils.buildPlan(
                "go🚀\u3000one\u3000two\u3000three\u3000four\u3000five\u3000six\u3000seven",
            )
        assertThat(unicodePlan.tokens).containsExactly("go🚀", "one", "two", "three", "four", "five")

        val mockEm = mock(EntityManager::class.java)
        val mockQuery = mock(Query::class.java)
        given(mockEm.createNativeQuery(anyString())).willReturn(mockQuery)
        given(mockQuery.resultList).willReturn(listOf(101L))
        val nonTxExecutor = PostPGroongaSearchExecutor(mockEm)
        val nonTxResult =
            nonTxExecutor.findPublicSearchIds(
                plan = PGroongaQueryUtils.buildPlan("kotlin"),
                safeTagToken = null,
                safeSeries = "",
                pageable = PageRequest.of(0, 10, Sort.by(Sort.Direction.DESC, PostSearchSortType1.CREATED_AT.property)),
            )
        assertThat(nonTxResult.ids).containsExactly(101L)
        assertThat(nonTxResult.hasMore).isFalse()
    }

    @Test
    @DisplayName("findPublicSearchFacets는 단일 UNION ALL 쿼리로 집계하고 트랜잭션 예외 시에도 enable_seqscan을 복원한다")
    fun `findPublicSearchFacets runs single union all query and restores index scan hint on error`() {
        val executedSqls = mutableListOf<String>()
        val mockEm = mock(EntityManager::class.java)
        val hintQuery = mock(Query::class.java)
        val facetsQuery = mock(Query::class.java)

        given(mockEm.createNativeQuery(anyString())).willAnswer { invocation ->
            val sql = invocation.getArgument<String>(0)
            executedSqls += sql
            if (sql.startsWith("SET LOCAL enable_seqscan")) hintQuery else facetsQuery
        }
        given(facetsQuery.resultList).willReturn(
            listOf(
                arrayOf<Any?>("total", "", 3L),
                arrayOf<Any?>("tag", "spring", 1L),
                arrayOf<Any?>("tag", "kotlin", 2L),
                arrayOf<Any?>("series", "Backend", 2L),
            ),
        )

        val executor = PostPGroongaSearchExecutor(mockEm)
        org.springframework.transaction.support.TransactionSynchronizationManager
            .setActualTransactionActive(true)
        try {
            val res =
                executor.findPublicSearchFacets(
                    plan = PGroongaQueryUtils.buildPlan("kotlin"),
                    safeTagToken = null,
                    safeSeries = "",
                )
            assertThat(res.totalPosts).isEqualTo(3L)
            assertThat(res.tags.map { it.tag to it.count }).containsExactly("kotlin" to 2, "spring" to 1)
            assertThat(res.series.map { it.seriesName to it.count }).containsExactly("Backend" to 2L)
            assertThat(executedSqls).hasSize(3)
            assertThat(executedSqls[0]).isEqualTo("SET LOCAL enable_seqscan = off")
            assertThat(executedSqls[1]).contains("UNION ALL")
            assertThat(executedSqls[2]).isEqualTo("SET LOCAL enable_seqscan = on")

            executedSqls.clear()
            given(facetsQuery.resultList).willThrow(IllegalStateException("db boom"))
            org.assertj.core.api.Assertions
                .assertThatThrownBy {
                    executor.findPublicSearchFacets(
                        plan = PGroongaQueryUtils.buildPlan("kotlin"),
                        safeTagToken = null,
                        safeSeries = "",
                    )
                }.isInstanceOf(IllegalStateException::class.java)
            assertThat(executedSqls).hasSize(3)
            assertThat(executedSqls[0]).isEqualTo("SET LOCAL enable_seqscan = off")
            assertThat(executedSqls[2]).isEqualTo("SET LOCAL enable_seqscan = on")
        } finally {
            org.springframework.transaction.support.TransactionSynchronizationManager
                .setActualTransactionActive(false)
        }
    }
}
