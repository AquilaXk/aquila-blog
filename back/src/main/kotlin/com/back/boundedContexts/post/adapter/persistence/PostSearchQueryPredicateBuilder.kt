package com.back.boundedContexts.post.adapter.persistence

import com.back.boundedContexts.member.domain.shared.Member
import com.back.boundedContexts.post.model.QPost.post
import com.back.boundedContexts.post.model.QPostTagIndex.postTagIndex
import com.back.standard.dto.post.type1.PostSearchSortType1
import com.querydsl.core.BooleanBuilder
import com.querydsl.core.types.dsl.BooleanExpression
import com.querydsl.core.types.dsl.Expressions
import com.querydsl.core.types.dsl.NumberExpression
import com.querydsl.jpa.JPAExpressions
import java.time.Instant

/**
 * QueryDSL 검색 조건식, 커서 키셋 조건식, 키워드 적합도 점수 표현식 및 PGroonga 토큰 정규화 빌더.
 */
internal class PostSearchQueryPredicateBuilder {
    private class KeywordRelevanceWeights(
        val title: Int,
        val tag: Int,
    )

    fun appendSearchScopePredicates(
        builder: BooleanBuilder,
        author: Member?,
        normalizedKw: String,
        safeTagToken: String?,
        safeSeries: String,
        publicOnly: Boolean,
        adminStatus: String,
    ) {
        if (publicOnly) {
            builder.and(post.published.isTrue)
            builder.and(post.listed.isTrue)
        } else {
            when (adminStatus) {
                "draft" ->
                    builder.and(post.published.isFalse.and(post.isTempDraft.isTrue))
                "published" -> builder.and(post.published.isTrue)
                "private" -> builder.and(post.published.isFalse.and(post.isTempDraft.isFalse))
                "unlisted" ->
                    builder.and(
                        post.deletedAt.isNull
                            .and(post.published.isTrue)
                            .and(post.listed.isFalse),
                    )
            }
        }
        author?.let { builder.and(post.author.eq(it)) }
        if (normalizedKw.isNotBlank()) builder.and(buildKwPredicate(normalizedKw))
        if (safeTagToken != null) {
            builder.and(buildPostTagIndexPredicate(safeTagToken))
        }
        if (safeSeries.isNotEmpty()) {
            builder.and(
                post.seriesName.isNotNull.and(
                    post.seriesName
                        .trim()
                        .lower()
                        .eq(safeSeries.lowercase()),
                ),
            )
        }
    }

    fun buildKwPredicate(kw: String): BooleanExpression {
        val normalizedKeyword = kw.trim()
        val keywordTerms = buildKeywordTerms(normalizedKeyword)
        val basePredicate = buildKeywordTokenPredicate(normalizedKeyword)

        return keywordTerms.drop(1).fold(basePredicate) { acc, token ->
            acc.or(buildKeywordTokenPredicate(token))
        }
    }

    fun buildKeywordTokenPredicate(token: String): BooleanExpression {
        val normalizedTag = buildSafeTagToken(token)
        val tagPredicate =
            if (normalizedTag == null) {
                Expressions.booleanTemplate("1 = 0")
            } else {
                buildPostTagIndexPredicate(normalizedTag)
            }

        return buildPGroongaMatchPredicate(token).or(tagPredicate)
    }

    fun buildPGroongaMatchPredicate(token: String): BooleanExpression {
        val sanitizedToken = sanitizePGroongaQueryToken(token) ?: return Expressions.booleanTemplate("1 = 0")
        return Expressions.booleanTemplate(
            "function('pgroonga_post_match', {0}, {1}, {2}) = true",
            post.title,
            post.content,
            Expressions.constant(sanitizedToken),
        )
    }

    fun sanitizePGroongaQueryToken(raw: String): String? {
        if (raw.isEmpty()) return null
        val sb = StringBuilder(raw.length)
        var pendingSpace = false
        for (i in 0 until raw.length) {
            val ch = raw[i]
            val code = ch.code
            val isSeparator =
                if (code < 128) {
                    (ASCII_SEARCH_CHAR_FLAGS[code].toInt() and (FLAG_PGROONGA_SPECIAL or FLAG_WHITESPACE)) != 0
                } else {
                    ch.isWhitespace()
                }
            if (isSeparator) {
                if (sb.isNotEmpty()) {
                    pendingSpace = true
                }
            } else {
                if (pendingSpace) {
                    sb.append(' ')
                    pendingSpace = false
                }
                val normalized =
                    if (code in 0x41..0x5A) {
                        (code or 0x20).toChar()
                    } else {
                        ch
                    }
                sb.append(normalized)
            }
        }
        return if (sb.isEmpty()) null else sb.toString()
    }

    fun buildPostTagIndexPredicate(normalizedTag: String): BooleanExpression =
        JPAExpressions
            .selectOne()
            .from(postTagIndex)
            .where(
                postTagIndex.postId
                    .eq(post.id)
                    .and(postTagIndex.tag.lower().eq(normalizedTag)),
            ).exists()

    fun buildCursorPredicate(
        cursorSortValue: Long?,
        cursorId: Long?,
        sort: PostSearchSortType1,
    ): BooleanExpression? {
        if (cursorSortValue == null || cursorId == null || cursorId <= 0L) return null
        return when (sort) {
            PostSearchSortType1.HIT_COUNT -> {
                val cursorCount = cursorSortValue.toInt()
                post.hitCount
                    .lt(cursorCount)
                    .or(post.hitCount.eq(cursorCount).and(post.id.lt(cursorId)))
            }
            PostSearchSortType1.LIKES_COUNT -> {
                val cursorCount = cursorSortValue.toInt()
                post.likesCount
                    .lt(cursorCount)
                    .or(post.likesCount.eq(cursorCount).and(post.id.lt(cursorId)))
            }
            PostSearchSortType1.CREATED_AT_ASC -> {
                val cursorCreatedAt = resolveCursorInstant(cursorSortValue)
                post.createdAt
                    .gt(cursorCreatedAt)
                    .or(post.createdAt.eq(cursorCreatedAt).and(post.id.gt(cursorId)))
            }
            PostSearchSortType1.CREATED_AT,
            PostSearchSortType1.MODIFIED_AT,
            PostSearchSortType1.MODIFIED_AT_ASC,
            PostSearchSortType1.RELEVANCE,
            -> {
                val cursorCreatedAt = resolveCursorInstant(cursorSortValue)
                post.createdAt
                    .lt(cursorCreatedAt)
                    .or(post.createdAt.eq(cursorCreatedAt).and(post.id.lt(cursorId)))
            }
        }
    }

    fun buildSafeTagToken(tag: String?): String? = tag?.trim()?.takeIf { it.isNotBlank() }?.lowercase()

    /**
     * 참조 블로그의 검색 랭킹 전략(제목 우선 + 보조 신호)을 반영해
     * title > tags(post_tag_index) > content 순서로 점수를 부여한다.
     * 멀티 토큰 검색은 exact phrase와 token hit를 함께 반영해 후보 풀이 recency로 과도하게 쏠리지 않게 유지한다.
     */
    fun buildKeywordRelevanceExpression(keyword: String): NumberExpression<Int> {
        val keywordTerms = buildKeywordTerms(keyword)
        if (keywordTerms.isEmpty()) return zeroScore()

        return keywordTerms.withIndex().fold(zeroScore()) { acc, (index, term) ->
            val weights =
                if (index == 0) {
                    KeywordRelevanceWeights(title = 300, tag = 120)
                } else {
                    KeywordRelevanceWeights(title = 110, tag = 45)
                }

            acc
                .add(buildLikeScore(post.title, buildEscapedLikePattern(term), weights.title))
                .add(buildTagScore(term, weights.tag))
        }
    }

    private fun resolveCursorInstant(cursorSortValue: Long): Instant =
        if (kotlin.math.abs(cursorSortValue) >= MICROSECOND_THRESHOLD) {
            Instant.ofEpochSecond(
                Math.floorDiv(cursorSortValue, MICROSECONDS_PER_SECOND),
                Math.floorMod(cursorSortValue, MICROSECONDS_PER_SECOND) * NANOSECONDS_PER_MICROSECOND,
            )
        } else {
            Instant.ofEpochMilli(cursorSortValue)
        }

    private fun buildKeywordTerms(keyword: String): List<String> {
        val normalizedKeyword = keyword.trim().lowercase()
        if (normalizedKeyword.isEmpty()) return emptyList()

        val result = ArrayList<String>(5)
        result.add(normalizedKeyword)

        var tokenCount = 0
        var i = 0
        val len = normalizedKeyword.length
        while (i < len && tokenCount < MAX_EXTRA_KEYWORD_TERMS) {
            while (i < len && isSearchWhitespace(normalizedKeyword[i])) i++
            val start = i
            while (i < len && !isSearchWhitespace(normalizedKeyword[i])) i++
            if (i - start >= MIN_KEYWORD_TOKEN_LENGTH) {
                val token = normalizedKeyword.substring(start, i)
                if (!result.contains(token)) {
                    result.add(token)
                    tokenCount++
                }
            }
        }
        return result
    }

    private fun buildLikeScore(
        target: Any,
        likePattern: String,
        weight: Int,
    ): NumberExpression<Int> =
        Expressions.numberTemplate(
            Int::class.java,
            "case when lower({0}) like {1} then {2} else 0 end",
            target,
            Expressions.constant(likePattern),
            Expressions.constant(weight),
        )

    private fun buildTagScore(
        term: String,
        weight: Int,
    ): NumberExpression<Int> =
        Expressions.numberTemplate(
            Int::class.java,
            "case when {0} then {1} else 0 end",
            buildPostTagIndexPredicate(term),
            Expressions.constant(weight),
        )

    private fun zeroScore(): NumberExpression<Int> = Expressions.numberTemplate(Int::class.java, "0")

    private fun buildEscapedLikePattern(raw: String): String {
        val sb = StringBuilder(raw.length + 8).append('%')
        for (i in 0 until raw.length) {
            val ch = raw[i]
            if (ch == '\\' || ch == '%' || ch == '_') {
                sb.append('\\').append(ch)
            } else {
                sb.append(ch)
            }
        }
        return sb.append('%').toString()
    }

    companion object {
        private const val FLAG_PGROONGA_SPECIAL = 1
        private const val FLAG_WHITESPACE = 2

        // 근거·제약 고정 값: epoch millis(10^12대)와 epoch micros(10^15대)를 구분하는 10^14 임계값이다.
        private const val MICROSECOND_THRESHOLD = 100_000_000_000_000L
        private const val MICROSECONDS_PER_SECOND = 1_000_000L
        private const val NANOSECONDS_PER_MICROSECOND = 1_000L

        // 임의·조정 가능 값: 적합도 점수 가산 시 전체 구문 외 추가로 분해할 최대 토큰 수와 최소 길이다.
        private const val MAX_EXTRA_KEYWORD_TERMS = 4
        private const val MIN_KEYWORD_TOKEN_LENGTH = 2

        private val ASCII_SEARCH_CHAR_FLAGS =
            ByteArray(128).apply {
                for (c in "\"'()\\+-*~<>:@^$?[]{}|") {
                    this[c.code] = (this[c.code].toInt() or FLAG_PGROONGA_SPECIAL).toByte()
                }
                for (c in charArrayOf(' ', '\t', '\n', '\r', '\u000B', '\u000C', '\u001C', '\u001D', '\u001E', '\u001F')) {
                    this[c.code] = (this[c.code].toInt() or FLAG_WHITESPACE).toByte()
                }
            }

        fun isSearchWhitespace(ch: Char): Boolean {
            val code = ch.code
            return if (code < 128) (ASCII_SEARCH_CHAR_FLAGS[code].toInt() and FLAG_WHITESPACE) != 0 else ch.isWhitespace()
        }
    }
}
