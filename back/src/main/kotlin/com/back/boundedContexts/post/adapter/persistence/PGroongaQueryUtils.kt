package com.back.boundedContexts.post.adapter.persistence

/**
 * PGroonga 검색 쿼리 정규화·토큰화·주입 방어 유틸리티.
 *
 * 사용자 입력에서 제어 문자와 Groonga 쿼리 구문 메타문자(`"`, `\`)를 제거하고
 * 각 토큰을 리터럴 이중 인용구로 감싸 다중 토큰 AND-우선 OR 확장 쿼리를 생성한다.
 */
internal object PGroongaQueryUtils {
    // 비신뢰 검색어 입력 바이트/길이 상한 — 과도한 Groonga AST 확장 방지
    const val MAX_KEYWORD_LENGTH = 256

    // 단일 검색에서 Groonga 쿼리로 확장할 최대 토큰 수(임의 조정 가능)
    const val MAX_SEARCH_TOKENS = 6

    // 단일 검색 토큰 최대 길이(임의 조정 가능)
    const val MAX_TOKEN_LENGTH = 64

    // 태그/시리즈 패싯 필터 최대 길이 — PostPublishingMetadataValidator 시리즈 상한(120)과 정합
    const val MAX_FACET_FILTER_LENGTH = 120

    private val ASCII_WHITESPACE =
        BooleanArray(128).apply {
            this[' '.code] = true
            this['\t'.code] = true
            this['\n'.code] = true
            this['\r'.code] = true
            this[11] = true
            this[12] = true
        }

    data class SearchQueryPlan(
        val rawWasBlank: Boolean,
        val tokens: List<String>,
        val pgroongaMatchQuery: String?,
        val pgroongaSnippetQuery: String?,
        val normalizedPhrase: String,
    ) {
        val isUnsatisfiableInput: Boolean
            get() = !rawWasBlank && tokens.isEmpty()
    }

    fun buildPlan(rawKeyword: String): SearchQueryPlan {
        val trimmed = rawKeyword.trim()
        if (trimmed.isEmpty()) {
            return SearchQueryPlan(
                rawWasBlank = true,
                tokens = emptyList(),
                pgroongaMatchQuery = null,
                pgroongaSnippetQuery = null,
                normalizedPhrase = "",
            )
        }
        val bounded = if (trimmed.length > MAX_KEYWORD_LENGTH) trimmed.substring(0, MAX_KEYWORD_LENGTH) else trimmed
        val tokens = extractSafeTokens(bounded)
        if (tokens.isEmpty()) {
            return SearchQueryPlan(
                rawWasBlank = false,
                tokens = emptyList(),
                pgroongaMatchQuery = null,
                pgroongaSnippetQuery = null,
                normalizedPhrase = "",
            )
        }
        val quoted = tokens.map { "\"$it\"" }
        val matchQuery =
            if (quoted.size == 1) {
                quoted[0]
            } else {
                val andClause = quoted.joinToString(separator = " ", prefix = "(", postfix = ")")
                val orClause = quoted.joinToString(separator = " OR ")
                "$andClause OR $orClause"
            }
        val snippetQuery = quoted.joinToString(separator = " OR ")
        return SearchQueryPlan(
            rawWasBlank = false,
            tokens = tokens,
            pgroongaMatchQuery = matchQuery,
            pgroongaSnippetQuery = snippetQuery,
            normalizedPhrase = tokens.joinToString(" "),
        )
    }

    fun normalizeFacetFilter(raw: String?): String {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.isEmpty()) return ""
        if (trimmed.length > MAX_FACET_FILTER_LENGTH) return ""
        for (i in trimmed.indices) {
            val code = trimmed[i].code
            if (code < 0x20 || code == 0x7F) return ""
        }
        return trimmed
    }

    fun escapeSqlLikePattern(raw: String): String {
        val sb = StringBuilder(raw.length + 4)
        for (i in raw.indices) {
            val ch = raw[i]
            if (ch == '\\' || ch == '%' || ch == '_') {
                sb.append('\\')
            }
            sb.append(ch)
        }
        return sb.toString()
    }

    private fun isTokenDelimiterAscii(ch: Char): Boolean {
        val code = ch.code
        if (code < 0x20 || code == 0x7F || ASCII_WHITESPACE[code]) return true
        return when (ch) {
            '"', '\'', '(', ')', '\\', '+', '-', '*', '~', '<', '>', ':', '@', '^', '$', '?', '[', ']', '{', '}', '|' -> true
            else -> false
        }
    }

    private fun extractSafeTokens(boundedInput: String): List<String> {
        val result = ArrayList<String>(MAX_SEARCH_TOKENS)
        val seen = HashSet<String>(MAX_SEARCH_TOKENS * 2)
        val tokenBuf = StringBuilder(32)

        fun flushToken() {
            if (tokenBuf.isEmpty()) return
            if (result.size < MAX_SEARCH_TOKENS && containsSearchableCharacter(tokenBuf)) {
                val token = tokenBuf.toString()
                val lower = token.lowercase()
                if (seen.add(lower)) {
                    result.add(token)
                }
            }
            tokenBuf.setLength(0)
        }

        var index = 0
        val len = boundedInput.length
        while (index < len) {
            val ch = boundedInput[index]
            if (ch.code < 128) {
                if (isTokenDelimiterAscii(ch)) {
                    flushToken()
                    if (result.size >= MAX_SEARCH_TOKENS) break
                } else {
                    if (tokenBuf.length < MAX_TOKEN_LENGTH) {
                        tokenBuf.append(ch)
                    }
                }
                index++
                continue
            }
            val cp: Int
            val step: Int
            if (Character.isHighSurrogate(ch) && index + 1 < len && Character.isLowSurrogate(boundedInput[index + 1])) {
                cp = Character.toCodePoint(ch, boundedInput[index + 1])
                step = 2
            } else {
                cp = ch.code
                step = 1
            }
            if (Character.isWhitespace(cp)) {
                flushToken()
                if (result.size >= MAX_SEARCH_TOKENS) break
            } else if (!Character.isISOControl(cp)) {
                if (tokenBuf.length + step <= MAX_TOKEN_LENGTH) {
                    tokenBuf.append(boundedInput, index, index + step)
                }
            }
            index += step
        }
        flushToken()
        return result
    }

    private fun containsSearchableCharacter(token: CharSequence): Boolean {
        var i = 0
        while (i < token.length) {
            val cp = Character.codePointAt(token, i)
            if (Character.isLetterOrDigit(cp)) return true
            i += Character.charCount(cp)
        }
        return false
    }
}
