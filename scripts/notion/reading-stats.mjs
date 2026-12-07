/**
 * Unified mixed Korean/CJK character + Latin word reading time calculator.
 * Kept in exact parity with `src/libs/markdown/readingTimeModel.ts`.
 *
 * References:
 * - ngryman/reading-time (MIT)
 * - NotionX/react-notion-x (MIT, packages/notion-utils/src/estimate-page-read-time.ts)
 */

// 근거·제약 고정 값: 한국어·CJK 분당 500자, 영문·라틴 분당 220단어 혼합 읽기 속도 기준.
export const CJK_CHARS_PER_MINUTE = 500
export const LATIN_WORDS_PER_MINUTE = 220

/** @param {number} cp */
export const isCjkCodePoint = (cp) =>
  (cp >= 0xac00 && cp <= 0xd7a3) || // Hangul Syllables
  (cp >= 0x1100 && cp <= 0x11ff) || // Hangul Jamo
  (cp >= 0x3130 && cp <= 0x318f) || // Hangul Compatibility Jamo
  (cp >= 0x4e00 && cp <= 0x9fff) || // CJK Unified Ideographs
  (cp >= 0x3400 && cp <= 0x4dbf) || // CJK Extension A
  (cp >= 0x3040 && cp <= 0x30ff) // Hiragana & Katakana

/** @param {number} cp */
const isLatinWordChar = (cp) =>
  (cp >= 0x30 && cp <= 0x39) || // 0-9
  (cp >= 0x41 && cp <= 0x5a) || // A-Z
  (cp >= 0x61 && cp <= 0x7a) || // a-z
  (cp >= 0xc0 && cp <= 0x024f) // Latin-1 Supplement & Extended

/** @param {number} cp */
const isWhitespaceCodePoint = (cp) =>
  cp === 0x20 || (cp >= 0x09 && cp <= 0x0d) || cp === 0xa0 || cp === 0x3000 || cp === 0xfeff

/**
 * Strips fenced code blocks, inline code, HTML comments, and Markdown control tokens
 * before counting reading volume.
 *
 * @param {string} markdown
 * @returns {string}
 */
export const stripMarkdownForReadingStats = (markdown) =>
  String(markdown || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]+`/g, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/\{\{color:[^|}]+\|([^}]+)\}\}/g, "$1")
    .replace(/:::[a-zA-Z0-9_-]+[^\n]*/g, " ")
    .replace(/:::/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/<\/?[a-zA-Z][^>]*>/g, " ")

/**
 * Computes mixed Korean/CJK + Latin reading stats in a single code-point pass.
 *
 * @param {string} markdown
 * @returns {{ wordCount: number, cjkCharCount: number, latinWordCount: number, readingMinutes: number }}
 */
export const estimateReadingStats = (markdown) => {
  const source = String(markdown || "")
  const trimmed = source.trim()
  if (!trimmed) {
    return { wordCount: 0, cjkCharCount: 0, latinWordCount: 0, readingMinutes: 0 }
  }

  const plain = stripMarkdownForReadingStats(source)
  let cjkCharCount = 0
  let latinWordCount = 0
  let whitespaceWords = 0
  let inLatinWord = false
  let inWhitespaceWord = false

  for (let i = 0; i < plain.length; i += 1) {
    const cp = plain.codePointAt(i) ?? 0
    if (cp > 0xffff) i += 1

    if (isWhitespaceCodePoint(cp)) {
      inLatinWord = false
      inWhitespaceWord = false
      continue
    }

    if (!inWhitespaceWord) {
      inWhitespaceWord = true
      whitespaceWords += 1
    }

    if (isCjkCodePoint(cp)) {
      cjkCharCount += 1
      inLatinWord = false
    } else if (isLatinWordChar(cp)) {
      if (!inLatinWord) {
        inLatinWord = true
        latinWordCount += 1
      }
    } else {
      inLatinWord = false
    }
  }

  const rawMinutes =
    cjkCharCount / CJK_CHARS_PER_MINUTE + latinWordCount / LATIN_WORDS_PER_MINUTE
  const readingMinutes =
    rawMinutes > 0 ? Math.max(1, Math.ceil(rawMinutes)) : 1

  return {
    wordCount: whitespaceWords,
    cjkCharCount,
    latinWordCount,
    readingMinutes,
  }
}
