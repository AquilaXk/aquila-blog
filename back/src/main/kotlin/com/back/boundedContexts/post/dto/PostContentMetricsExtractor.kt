package com.back.boundedContexts.post.dto

import com.back.global.util.StripedDigestLruCache
import com.back.global.util.Utf8ChunkDigest
import com.back.global.util.Utf8ChunkDigest.Digest128

/**
 * 마크다운 본문/HTML에서 단어 수와 예상 읽기 시간(분)을 단일 패스로 계산한다.
 *
 * 128-바이트 ASCII 공백 LUT와 16-stripe 128-bit 다이제스트 LRU 캐시를 사용해
 * 재할당과 반복 스캔 없이 상세 DTO·캐시 엔트리에 메트릭을 채운다.
 */
object PostContentMetricsExtractor {
    data class ContentMetrics(
        val wordCount: Int,
        val readingMinutes: Int,
    )

    internal const val MAX_CACHE_ENTRIES = 256

    // 문서 읽기 속도 기준: 한국어·영문 혼합 기술 문서 평균 분당 500자(공백 제외)
    internal const val CHARS_PER_MINUTE = 500

    // 게시글 본문 프로토콜 상한(2 MiB)에 맞춘 단일 패스 스캔 상한 — 초과 입력도 O(1) 상한에서 절단
    internal const val MAX_SCAN_CHARS = 2_097_152

    // 비정상적으로 긴 미닫힘 프론트매터 탐색 상한(임의 조정 가능)
    private const val MAX_FRONTMATTER_LINES = 64

    private const val EMPTY_KEY = -1L

    private val ASCII_WHITESPACE =
        BooleanArray(128).apply {
            this[' '.code] = true
            this['\t'.code] = true
            this['\n'.code] = true
            this['\r'.code] = true
            this[11] = true
            this[12] = true
        }

    private val metricsCache = StripedDigestLruCache<ContentMetrics>(MAX_CACHE_ENTRIES)
    private val EMPTY_METRICS = ContentMetrics(wordCount = 0, readingMinutes = 0)

    fun extract(
        content: String,
        contentHtml: String? = null,
    ): ContentMetrics {
        if (content.isBlank() && contentHtml.isNullOrBlank()) {
            return EMPTY_METRICS
        }
        val key = computeCacheKey(content, contentHtml)
        metricsCache.get(key)?.let { return it }

        val computed = computeMetrics(content, contentHtml)
        metricsCache.put(key, computed)
        return computed
    }

    internal fun clearCache() {
        metricsCache.clear()
    }

    private fun computeCacheKey(
        content: String,
        contentHtml: String?,
    ): Digest128 {
        val contentScanLen = minOf(content.length, MAX_SCAN_CHARS)
        val contentDigest = Utf8ChunkDigest.sha256Digest128Range(content, 0, contentScanLen)
        val html = contentHtml
        if (html.isNullOrBlank() || hasMarkdownBody(content, contentScanLen)) {
            val totalLength = content.length.toLong()
            return if (content.length <= MAX_SCAN_CHARS) {
                contentDigest
            } else {
                Digest128(
                    contentDigest.highBits xor (totalLength shl 32 or (totalLength ushr 32)),
                    contentDigest.lowBits xor (totalLength * -7046029254386353131L),
                )
            }
        }
        val htmlScanLen = minOf(html.length, MAX_SCAN_CHARS)
        val htmlDigest = Utf8ChunkDigest.sha256Digest128Range(html, 0, htmlScanLen)
        return Digest128(
            contentDigest.highBits xor htmlDigest.highBits xor EMPTY_KEY,
            contentDigest.lowBits xor htmlDigest.lowBits xor html.length.toLong(),
        )
    }

    private fun hasMarkdownBody(
        content: String,
        limit: Int,
    ): Boolean {
        if (limit == 0) return false
        val bodyStart = skipLeadingMetadata(content, limit)
        return skipWhitespace(content, bodyStart, limit) < limit
    }

    private fun computeMetrics(
        content: String,
        contentHtml: String?,
    ): ContentMetrics {
        val contentMetrics = scanMarkdownBody(content)
        if (contentMetrics.wordCount > 0 || contentHtml.isNullOrBlank()) {
            return contentMetrics
        }
        return scanHtmlText(contentHtml)
    }

    private fun scanMarkdownBody(content: String): ContentMetrics {
        val limit = minOf(content.length, MAX_SCAN_CHARS)
        if (limit == 0) return EMPTY_METRICS
        val bodyStart = skipLeadingMetadata(content, limit)
        if (bodyStart >= limit) return EMPTY_METRICS
        return countWordsAndVisibleChars(content, bodyStart, limit)
    }

    private fun skipLeadingMetadata(
        content: String,
        limit: Int,
    ): Int {
        var cursor = skipWhitespace(content, 0, limit)
        if (cursor >= limit) return limit

        // YAML frontmatter (`--- ... ---`) 건너뛰기 — 닫는 울타리가 없으면 본문 시작으로 유지
        val openingLineEnd = findLineEnd(content, cursor, limit)
        if (isClosingFrontmatterFence(content, cursor, openingLineEnd)) {
            var linePos = advancePastLine(content, openingLineEnd, limit)
            var scannedLines = 0
            while (linePos < limit && scannedLines < MAX_FRONTMATTER_LINES) {
                val lineEnd = findLineEnd(content, linePos, limit)
                if (isClosingFrontmatterFence(content, linePos, lineEnd)) {
                    return advancePastLine(content, lineEnd, limit)
                }
                linePos = advancePastLine(content, lineEnd, limit)
                scannedLines++
            }
            return cursor
        }

        // 선두 key:value 메타데이터 라인(`tags:`, `category:`, `summary:`, `thumbnail:`) 건너뛰기
        while (cursor < limit) {
            val lineEnd = findLineEnd(content, cursor, limit)
            if (cursor == lineEnd) {
                cursor = advancePastLine(content, lineEnd, limit)
                continue
            }
            val colonIndex = content.indexOf(':', startIndex = cursor)
            if (colonIndex < 0 || colonIndex >= lineEnd) break
            val kind = PostHeaderMetadataMatcher.matchKeyKind(content, cursor, colonIndex)
            if (kind == PostHeaderMetadataMatcher.KIND_NONE) break
            cursor = advancePastLine(content, lineEnd, limit)
        }
        return cursor
    }

    private fun countWordsAndVisibleChars(
        text: String,
        start: Int,
        limit: Int,
    ): ContentMetrics {
        var words = 0
        var nonWhitespaceChars = 0
        var inWord = false
        var index = start
        while (index < limit) {
            val ch = text[index]
            val cp: Int
            val step: Int
            if (ch.code < 128) {
                if (ASCII_WHITESPACE[ch.code]) {
                    inWord = false
                    index++
                    continue
                }
                nonWhitespaceChars++
                if (!inWord) {
                    words++
                    inWord = true
                }
                index++
                continue
            }
            if (Character.isHighSurrogate(ch) && index + 1 < limit && Character.isLowSurrogate(text[index + 1])) {
                cp = Character.toCodePoint(ch, text[index + 1])
                step = 2
            } else {
                cp = ch.code
                step = 1
            }
            if (Character.isWhitespace(cp)) {
                inWord = false
            } else {
                nonWhitespaceChars++
                if (!inWord) {
                    words++
                    inWord = true
                }
            }
            index += step
        }
        if (nonWhitespaceChars == 0) return EMPTY_METRICS
        val minutes = maxOf(1, (nonWhitespaceChars + CHARS_PER_MINUTE - 1) / CHARS_PER_MINUTE)
        return ContentMetrics(wordCount = words, readingMinutes = minutes)
    }

    private fun scanHtmlText(html: String): ContentMetrics {
        val limit = minOf(html.length, MAX_SCAN_CHARS)
        var words = 0
        var nonWhitespaceChars = 0
        var inWord = false
        var inTag = false
        var index = 0
        while (index < limit) {
            val ch = html[index]
            if (inTag) {
                if (ch == '>') {
                    inTag = false
                }
                index++
                continue
            }
            if (ch == '<') {
                // 블록 경계 태그만 단어 구분자로 취급하고, 인라인 태그(<strong>world</strong>!)는 단어 연속성을 유지한다.
                if (isBlockBoundaryTagStart(html, index + 1, limit)) {
                    inWord = false
                }
                inTag = true
                index++
                continue
            }
            if (ch.code < 128) {
                if (ASCII_WHITESPACE[ch.code]) {
                    inWord = false
                } else {
                    nonWhitespaceChars++
                    if (!inWord) {
                        words++
                        inWord = true
                    }
                }
                index++
                continue
            }
            val cp: Int
            val step: Int
            if (Character.isHighSurrogate(ch) && index + 1 < limit && Character.isLowSurrogate(html[index + 1])) {
                cp = Character.toCodePoint(ch, html[index + 1])
                step = 2
            } else {
                cp = ch.code
                step = 1
            }
            if (Character.isWhitespace(cp)) {
                inWord = false
            } else {
                nonWhitespaceChars++
                if (!inWord) {
                    words++
                    inWord = true
                }
            }
            index += step
        }
        if (nonWhitespaceChars == 0) return EMPTY_METRICS
        val minutes = maxOf(1, (nonWhitespaceChars + CHARS_PER_MINUTE - 1) / CHARS_PER_MINUTE)
        return ContentMetrics(wordCount = words, readingMinutes = minutes)
    }

    private fun skipWhitespace(
        text: String,
        start: Int,
        limit: Int,
    ): Int {
        var i = start
        while (i < limit && isWhitespaceChar(text[i])) i++
        return i
    }

    private fun findLineEnd(
        text: String,
        start: Int,
        limit: Int,
    ): Int {
        var i = start
        while (i < limit && text[i] != '\n' && text[i] != '\r') i++
        return i
    }

    private fun advancePastLine(
        text: String,
        lineEnd: Int,
        limit: Int,
    ): Int {
        var i = lineEnd
        if (i < limit && text[i] == '\r') i++
        if (i < limit && text[i] == '\n') i++
        return i
    }

    private fun isClosingFrontmatterFence(
        text: String,
        lineStart: Int,
        lineEnd: Int,
    ): Boolean {
        var end = lineEnd
        while (end > lineStart && isWhitespaceChar(text[end - 1])) end--
        var start = lineStart
        while (start < end && isWhitespaceChar(text[start])) start++
        return end - start == 3 && text[start] == '-' && text[start + 1] == '-' && text[start + 2] == '-'
    }

    private fun isWhitespaceChar(ch: Char): Boolean = if (ch.code < 128) ASCII_WHITESPACE[ch.code] else Character.isWhitespace(ch)

    private fun isBlockBoundaryTagStart(
        html: String,
        startAfterLt: Int,
        limit: Int,
    ): Boolean {
        var pos = startAfterLt
        if (pos < limit && html[pos] == '/') {
            pos++
        }
        if (pos >= limit || !html[pos].isLetter()) return false
        val nameStart = pos
        while (pos < limit && pos - nameStart < 12 && (html[pos].isLetterOrDigit())) {
            pos++
        }
        val tagName = html.substring(nameStart, pos).lowercase()
        return tagName in HTML_BLOCK_BREAK_TAGS
    }

    private val HTML_BLOCK_BREAK_TAGS =
        setOf(
            "p",
            "div",
            "br",
            "hr",
            "h1",
            "h2",
            "h3",
            "h4",
            "h5",
            "h6",
            "li",
            "ul",
            "ol",
            "blockquote",
            "pre",
            "tr",
            "td",
            "th",
            "table",
            "section",
            "article",
            "header",
            "footer",
            "nav",
            "aside",
            "figure",
            "figcaption",
            "dt",
            "dd",
            "address",
        )
}
