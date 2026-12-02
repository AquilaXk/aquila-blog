package com.back.boundedContexts.post.adapter.persistence

/**
 * PGroonga `pgroonga_snippet_html` 출력 HTML을 Fail-Closed로 정제·이스케이프한다.
 *
 * 허용 태그는 균형 잡힌 `<mark>...</mark>`만으로 제한하고,
 * 그 외 모든 HTML/스크립트/속성 조각은 엔티티 이스케이프로 무력화한다.
 */
internal object PGroongaSnippetSanitizer {
    private const val PGROONGA_SPAN_OPEN = "<span class=\"keyword\">"
    private const val PGROONGA_SPAN_CLOSE = "</span>"

    // 비신뢰 DB/마크다운 조각에 대한 단일 패스 스캔 상한(임의 조정 가능)
    internal const val MAX_RAW_INPUT_CHARS = 4096

    // 검색 피드 스니펫 가시 문자 상한(임의 조정 가능)
    internal const val MAX_VISIBLE_CHARS = 240

    fun sanitize(rawSnippet: String?): String? {
        if (rawSnippet.isNullOrBlank()) return null

        val limit = minOf(rawSnippet.length, MAX_RAW_INPUT_CHARS)
        val out = StringBuilder(minOf(limit, MAX_VISIBLE_CHARS * 2 + 32))
        var inMark = false
        var hasHighlight = false
        var hasNonWhitespaceText = false
        var visibleChars = 0
        var truncated = false
        var index = 0

        while (index < limit) {
            if (rawSnippet.startsWith(PGROONGA_SPAN_OPEN, startIndex = index) &&
                index + PGROONGA_SPAN_OPEN.length <= limit
            ) {
                if (!inMark) {
                    out.append("<mark>")
                    inMark = true
                    hasHighlight = true
                }
                index += PGROONGA_SPAN_OPEN.length
                continue
            }

            if (inMark &&
                rawSnippet.startsWith(PGROONGA_SPAN_CLOSE, startIndex = index) &&
                index + PGROONGA_SPAN_CLOSE.length <= limit
            ) {
                out.append("</mark>")
                inMark = false
                index += PGROONGA_SPAN_CLOSE.length
                continue
            }

            if (visibleChars >= MAX_VISIBLE_CHARS) {
                truncated = true
                break
            }

            val ch = rawSnippet[index]
            if (ch == '&') {
                val decoded = matchKnownHtmlEntity(rawSnippet, index, limit)
                if (decoded != null) {
                    val logicalChar = decoded.first
                    val entityLen = decoded.second
                    if (!isControlWhitespaceCollapseOnly(logicalChar)) {
                        appendEscapedChar(out, logicalChar)
                        if (!logicalChar.isWhitespace()) {
                            hasNonWhitespaceText = true
                        }
                        visibleChars++
                    }
                    index += entityLen
                    continue
                }
            }

            val cp: Int
            val step: Int
            if (Character.isHighSurrogate(ch) && index + 1 < limit && Character.isLowSurrogate(rawSnippet[index + 1])) {
                cp = Character.toCodePoint(ch, rawSnippet[index + 1])
                step = 2
            } else {
                cp = ch.code
                step = 1
            }

            if (cp < 0x20 || cp == 0x7F) {
                if (cp == '\n'.code || cp == '\r'.code || cp == '\t'.code) {
                    out.append(' ')
                    visibleChars++
                }
                index += step
                continue
            }

            if (step == 1) {
                appendEscapedChar(out, ch)
                if (!ch.isWhitespace()) {
                    hasNonWhitespaceText = true
                }
            } else {
                out.append(rawSnippet, index, index + step)
                if (!Character.isWhitespace(cp)) {
                    hasNonWhitespaceText = true
                }
            }
            visibleChars++
            index += step
        }

        if (inMark) {
            out.append("</mark>")
        }
        if (!hasNonWhitespaceText) {
            return null
        }
        val rendered = out.toString().trim()
        if (rendered.isEmpty()) return null
        val normalized = if (truncated) "$rendered..." else rendered
        return if (hasHighlight || normalized.isNotEmpty()) normalized else null
    }

    private fun isControlWhitespaceCollapseOnly(ch: Char): Boolean {
        val code = ch.code
        return (code < 0x20 || code == 0x7F) && ch != '\n' && ch != '\r' && ch != '\t'
    }

    private fun matchKnownHtmlEntity(
        text: String,
        start: Int,
        limit: Int,
    ): Pair<Char, Int>? {
        val remaining = limit - start
        if (remaining >= 4 && text.regionMatches(start, "&lt;", 0, 4)) return '<' to 4
        if (remaining >= 4 && text.regionMatches(start, "&gt;", 0, 4)) return '>' to 4
        if (remaining >= 5 && text.regionMatches(start, "&amp;", 0, 5)) return '&' to 5
        if (remaining >= 6 && text.regionMatches(start, "&quot;", 0, 6)) return '"' to 6
        if (remaining >= 5 && text.regionMatches(start, "&#39;", 0, 5)) return '\'' to 5
        if (remaining >= 6 && text.regionMatches(start, "&#x27;", 0, 6, ignoreCase = true)) return '\'' to 6
        if (remaining >= 6 && text.regionMatches(start, "&apos;", 0, 6)) return '\'' to 6
        return null
    }

    private fun appendEscapedChar(
        out: StringBuilder,
        ch: Char,
    ) {
        when (ch) {
            '&' -> out.append("&amp;")
            '<' -> out.append("&lt;")
            '>' -> out.append("&gt;")
            '"' -> out.append("&quot;")
            '\'' -> out.append("&#39;")
            '\n', '\r', '\t' -> out.append(' ')
            else -> out.append(ch)
        }
    }
}
